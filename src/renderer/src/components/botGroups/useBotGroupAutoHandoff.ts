import { useAtomValue, useSetAtom } from "jotai";
import { useEffect, useRef, useState } from "react";
import type { AgentProfile, ChatMessage } from "../../../../shared/types";
import type { BotGroup, BotGroupPlan } from "../../../../shared/types/botGroups";
import { applyBotGroupsSnapshotAtom, hydrateBotGroupsAtom, upsertBotGroupPlanAtom } from "../../atoms/bot-group-atoms";
import { sessionRuntimeByIdAtom } from "../../atoms/session-atoms";
import { sessionMessagesCacheAtom } from "../../atoms/session-state-atoms";
import { attachStepSession, evaluateAutoHandoff, transitionPlanStep } from "../../utils/botGroupOrchestrator";
import { isSessionTurnRunning } from "../../utils/sessionActivityClock";

export type PendingGroupHandoff = {
	groupId: string;
	targetAgentId: string;
	targetStepId?: string;
	prompt: string;
	nextPlan: BotGroupPlan;
};

/** 从会话消息缓存取出最新已完成的 assistant 最终回复（stopReason === "stop"）。 */
function readLastCompletedAssistantReply(cache: Record<string, { messages: ChatMessage[] } | undefined>, sessionId: string): string {
	const messages = cache[sessionId]?.messages;
	if (!messages) return "";
	for (let i = messages.length - 1; i >= 0; i -= 1) {
		const msg = messages[i];
		if (msg.role === "assistant" && msg.stopReason !== "toolUse" && msg.stopReason !== "pending") {
			const text = (msg.textWithoutThinking ?? msg.text).trim();
			if (text) return text;
		}
	}
	return "";
}

function isSessionRunning(runtimes: Record<string, { sessionId?: string; state?: unknown; status?: unknown }>, sessionId: string): boolean {
	for (const runtime of Object.values(runtimes)) {
		if (runtime.sessionId === sessionId) {
			return isSessionTurnRunning(runtime.state as Parameters<typeof isSessionTurnRunning>[0], runtime.status as Parameters<typeof isSessionTurnRunning>[1]);
		}
	}
	return false;
}

/**
 * 群聊主进程同步 + 受控自动交接 Hook：
 * - 挂载时执行一次 hydrate（含从旧 localStorage 的幂等迁移），并订阅 botGroups:changed；
 * - 监听运行中步骤关联会话的完成态，经过 evaluateAutoHandoff（防误唤醒 / 防递归 / 止损水位线 / 幂等 / 轮次上限）：
 *   - `plan.autoHandoff === true` 时自动派发并绑定新 sessionId；
 *   - 否则放入 `pendingHandoffs` 供用户在计划卡上确认派发（默认安全确认模式）。
 */
export function useBotGroupAutoHandoff(params: { groups: readonly BotGroup[]; plansByGroup: Record<string, BotGroupPlan>; agentMap: ReadonlyMap<string, AgentProfile>; onStartGroupSession: (agentId: string, text: string) => Promise<{ projectId: string; sessionId: string } | null> }) {
	const { groups, plansByGroup, agentMap, onStartGroupSession } = params;
	const hydrate = useSetAtom(hydrateBotGroupsAtom);
	const applySnapshot = useSetAtom(applyBotGroupsSnapshotAtom);
	const upsertPlan = useSetAtom(upsertBotGroupPlanAtom);
	const runtimes = useAtomValue(sessionRuntimeByIdAtom);
	const messageCache = useAtomValue(sessionMessagesCacheAtom);

	const [pendingHandoffs, setPendingHandoffs] = useState<Record<string, PendingGroupHandoff>>({});
	const evaluatedRepliesRef = useRef<Set<string>>(new Set());

	useEffect(() => {
		void hydrate();
		const bridge = typeof window !== "undefined" ? window.piDesktop?.botGroups : undefined;
		if (!bridge) return;
		return bridge.onChanged(() => {
			void bridge.getSnapshot().then((snapshot) => applySnapshot(snapshot));
		});
	}, [applySnapshot, hydrate]);

	useEffect(() => {
		for (const group of groups) {
			const plan = plansByGroup[group.id];
			if (!plan || plan.status !== "running") continue;
			const runningStep = plan.steps.find((s) => s.status === "running" && s.sessionId);
			if (!runningStep?.sessionId) continue;

			if (isSessionRunning(runtimes, runningStep.sessionId)) continue;
			const replyText = readLastCompletedAssistantReply(messageCache, runningStep.sessionId);
			if (!replyText) continue;

			const evalKey = `${plan.sequence}:${runningStep.id}:${runningStep.sessionId}:${replyText.length}`;
			if (evaluatedRepliesRef.current.has(evalKey)) continue;
			evaluatedRepliesRef.current.add(evalKey);

			const members = group.memberAgentIds
				.map((id) => agentMap.get(id))
				.filter((a): a is AgentProfile => a !== undefined)
				.map((a) => ({ id: a.id, name: a.name }));

			const progressed = transitionPlanStep(plan, runningStep.id, "passed");
			const result = evaluateAutoHandoff(progressed, {
				sequence: plan.sequence,
				speakerAgentId: runningStep.ownerAgentId,
				replyText,
				members,
			});
			if (result.action !== "handoff") continue;

			if (plan.autoHandoff) {
				const marked = result.targetStepId ? transitionPlanStep(result.nextPlan, result.targetStepId, "running") : result.nextPlan;
				upsertPlan(marked);
				void onStartGroupSession(result.targetAgentId, result.prompt).then((created) => {
					if (created && result.targetStepId) {
						upsertPlan(attachStepSession(marked, result.targetStepId, created));
					}
				});
			} else {
				setPendingHandoffs((prev) => ({
					...prev,
					[group.id]: {
						groupId: group.id,
						targetAgentId: result.targetAgentId,
						...(result.targetStepId ? { targetStepId: result.targetStepId } : {}),
						prompt: result.prompt,
						nextPlan: result.nextPlan,
					},
				}));
			}
		}
	}, [agentMap, groups, messageCache, onStartGroupSession, plansByGroup, runtimes, upsertPlan]);

	const confirmHandoff = async (groupId: string) => {
		const item = pendingHandoffs[groupId];
		if (!item) return;
		setPendingHandoffs((prev) => {
			const next = { ...prev };
			delete next[groupId];
			return next;
		});
		const marked = item.targetStepId ? transitionPlanStep(item.nextPlan, item.targetStepId, "running") : item.nextPlan;
		upsertPlan(marked);
		const created = await onStartGroupSession(item.targetAgentId, item.prompt);
		if (created && item.targetStepId) {
			upsertPlan(attachStepSession(marked, item.targetStepId, created));
		}
	};

	const dismissHandoff = (groupId: string) => {
		setPendingHandoffs((prev) => {
			const next = { ...prev };
			delete next[groupId];
			return next;
		});
	};

	return { pendingHandoffs, confirmHandoff, dismissHandoff };
}
