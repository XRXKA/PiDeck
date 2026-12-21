import { useAtomValue, useSetAtom, useStore } from "jotai";
import { selectAtom } from "jotai/utils";
import { useEffect, useMemo, useRef, useState } from "react";
import type { AgentProfile, ChatMessage } from "../../../../shared/types";
import type { BotGroup, BotGroupPlan } from "../../../../shared/types/botGroups";
import { applyBotGroupsSnapshotAtom, hydrateBotGroupsAtom, upsertBotGroupPlanAtom } from "../../atoms/bot-group-atoms";
import { sessionRuntimeByIdAtom } from "../../atoms/session-atoms";
import { sessionMessagesCacheAtom } from "../../atoms/session-state-atoms";
import { attachStepSession, computeWatchedSessionsSignature, evaluateAutoHandoff, transitionPlanStep } from "../../utils/botGroupOrchestrator";
import { isSessionTurnRunning } from "../../utils/sessionActivityClock";

export type PendingGroupHandoff = {
	groupId: string;
	targetAgentId: string;
	targetStepId?: string;
	prompt: string;
	nextPlan: BotGroupPlan;
};

/** 从会话消息缓存取出最新已完成的 assistant 最终回复（排除 toolUse / pending 中间态）。 */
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
 * 群聊主进程同步 + 受控自动交接 Hook（性能隔离版）：
 * - 不直接订阅全局 `sessionMessagesCacheAtom` / `sessionRuntimeByIdAtom`；
 * - 仅对「运行中且已绑定 sessionId 的群聊步骤」通过 `selectAtom` 派生布尔签名字符串，
 *   流式输出期间签名不变 → 零重渲染；
 * - 只有某个监听会话变为非运行态时，才通过 `store.get(sessionMessagesCacheAtom)` 惰性读取最终回复；
 * - 用 ref 稳定 `onStartGroupSession`，避免父级内联箭头函数反复触发 effect。
 */
export function useBotGroupAutoHandoff(params: { groups: readonly BotGroup[]; plansByGroup: Record<string, BotGroupPlan>; agentMap: ReadonlyMap<string, AgentProfile>; onStartGroupSession: (agentId: string, text: string) => Promise<{ projectId: string; sessionId: string } | null> }) {
	const { groups, plansByGroup, agentMap, onStartGroupSession } = params;
	const store = useStore();
	const hydrate = useSetAtom(hydrateBotGroupsAtom);
	const applySnapshot = useSetAtom(applyBotGroupsSnapshotAtom);
	const upsertPlan = useSetAtom(upsertBotGroupPlanAtom);

	const onStartRef = useRef(onStartGroupSession);
	onStartRef.current = onStartGroupSession;

	const [pendingHandoffs, setPendingHandoffs] = useState<Record<string, PendingGroupHandoff>>({});
	const evaluatedRepliesRef = useRef<Set<string>>(new Set());

	const watchedKey = useMemo(() => {
		const ids: string[] = [];
		for (const group of groups) {
			const plan = plansByGroup[group.id];
			if (!plan || plan.status !== "running") continue;
			const runningStep = plan.steps.find((s) => s.status === "running" && s.sessionId);
			if (runningStep?.sessionId) ids.push(runningStep.sessionId);
		}
		return ids.sort().join("\0");
	}, [groups, plansByGroup]);

	// 只派生基础类型 string：没有被监听步骤时立即返回 ""，有步骤时仅在运行态翻转才触发重渲染。
	const runningSignatureAtom = useMemo(
		() =>
			selectAtom(
				sessionRuntimeByIdAtom,
				(runtimes) => {
					if (!watchedKey) return "";
					return computeWatchedSessionsSignature(watchedKey.split("\0"), (id) => isSessionRunning(runtimes, id));
				},
				Object.is,
			),
		[watchedKey],
	);
	const runningSignature = useAtomValue(runningSignatureAtom);

	useEffect(() => {
		void hydrate();
		const bridge = typeof window !== "undefined" ? window.piDesktop?.botGroups : undefined;
		if (!bridge) return;
		return bridge.onChanged(() => {
			void bridge.getSnapshot().then((snapshot) => applySnapshot(snapshot));
		});
	}, [applySnapshot, hydrate]);

	useEffect(() => {
		if (!watchedKey) return;
		const runtimes = store.get(sessionRuntimeByIdAtom);
		const messageCache = store.get(sessionMessagesCacheAtom);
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
				group,
			});
			if (result.action !== "handoff") continue;

			if (plan.autoHandoff) {
				const marked = result.targetStepId ? transitionPlanStep(result.nextPlan, result.targetStepId, "running") : result.nextPlan;
				upsertPlan(marked);
				void onStartRef.current(result.targetAgentId, result.prompt).then((created) => {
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
	}, [agentMap, groups, plansByGroup, runningSignature, store, upsertPlan, watchedKey]);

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
		const created = await onStartRef.current(item.targetAgentId, item.prompt);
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
