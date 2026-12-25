/**
 * 群聊编排纯状态机（阶段 2 运行时内核）：
 * - 借鉴 PiBot：结构化执行计划卡（步骤、负责人、依赖、并行标记、交付物）、失败处置五选项、暂停/继续。
 * - 借鉴 Orca：
 *   1. `handedOffKeys` / `mailedKeys` 幂等集合，同一 turn 不重复唤醒同一成员；
 *   2. `stoppedThroughSequence` 单调递增止损水位线，停止后迟到的异步回调不得继续派发。
 */

import type { BotGroup, BotGroupPlan, BotGroupPlanStatus, BotGroupPlanStep, BotGroupStepResolution, BotGroupStepStatus } from "../../../shared/types/botGroups";
import { canHandoffBetween, extractMentionedMemberIds } from "./botGroups";

export type { BotGroupPlan, BotGroupPlanStatus, BotGroupPlanStep, BotGroupStepResolution, BotGroupStepStatus };

/** 单轮最多允许委派的子任务数（借鉴 PiBot：防失控扩散）。 */
export const MAX_DELEGATIONS_PER_TURN = 3;

export function createGroupPlan(input: { id: string; groupId: string; title: string; maxAutoRounds: number; steps: Array<{ id: string; title: string; ownerAgentId: string; dependsOn?: string[]; parallel?: boolean; deliverables?: string[]; worktreeBranch?: string }>; now?: number }): BotGroupPlan {
	return {
		id: input.id,
		groupId: input.groupId,
		title: input.title.trim() || "执行计划",
		status: "draft",
		steps: input.steps.map((s) => ({
			id: s.id,
			title: s.title,
			ownerAgentId: s.ownerAgentId,
			dependsOn: s.dependsOn ?? [],
			...(s.parallel ? { parallel: true } : {}),
			...(s.deliverables?.length ? { deliverables: s.deliverables } : {}),
			...(s.worktreeBranch?.trim() ? { worktreeBranch: s.worktreeBranch.trim() } : {}),
			status: "pending",
		})),
		autoRoundCount: 0,
		maxAutoRounds: input.maxAutoRounds,
		sequence: 1,
		stoppedThroughSequence: 0,
		handedOffKeys: [],
		updatedAt: input.now ?? Date.now(),
	};
}

/**
 * 非递归委派守卫（借鉴 PiBot）：
 * - 只有顶层统筹 turn（depth === 0）可以委派，禁止成员二次递归委派；
 * - 单轮委派总数不得超过 `MAX_DELEGATIONS_PER_TURN`（默认 3）。
 */
export function canDelegateTask(input: { depth: number; usedCount: number; maxPerTurn?: number }): { allowed: true } | { allowed: false; reason: "recursive" | "limit" } {
	if (input.depth > 0) return { allowed: false, reason: "recursive" };
	const cap = input.maxPerTurn ?? MAX_DELEGATIONS_PER_TURN;
	if (input.usedCount >= cap) return { allowed: false, reason: "limit" };
	return { allowed: true };
}

/** 将某一步骤与真实会话 id / 项目 id / worktree 分支关联，方便人工从计划卡一键回跳。 */
export function attachStepSession(plan: BotGroupPlan, stepId: string, meta: { sessionId?: string; projectId?: string; worktreeBranch?: string }, now = Date.now()): BotGroupPlan {
	return {
		...plan,
		steps: plan.steps.map((step) =>
			step.id === stepId
				? {
						...step,
						...(meta.sessionId?.trim() ? { sessionId: meta.sessionId.trim() } : {}),
						...(meta.projectId?.trim() ? { projectId: meta.projectId.trim() } : {}),
						...(meta.worktreeBranch?.trim() ? { worktreeBranch: meta.worktreeBranch.trim() } : {}),
					}
				: step,
		),
		updatedAt: now,
	};
}

export function setPlanAutoHandoff(plan: BotGroupPlan, enabled: boolean, now = Date.now()): BotGroupPlan {
	return { ...plan, autoHandoff: enabled ? true : undefined, updatedAt: now };
}

/** 归档/取消归档计划（借鉴 Reman：全完成后自动可收起，避免旧计划干扰当前视图）。 */
export function setPlanArchived(plan: BotGroupPlan, archived: boolean, now = Date.now()): BotGroupPlan {
	return { ...plan, archived: archived ? true : undefined, updatedAt: now };
}

/**
 * 计划摘要防压缩丢失判定（借鉴 Reman `Plans.restore`）：
 * 只有计划仍有未完成步骤且上一份计划摘要已不在上下文中时，才建议重新补回。
 */
export function shouldRestorePlanSummary(input: { plan: BotGroupPlan; lastSummaryVisible: boolean }): boolean {
	if (input.plan.archived || input.plan.status === "completed") return false;
	const hasUnfinished = input.plan.steps.some((s) => s.status !== "passed" && s.status !== "skipped");
	return hasUnfinished && !input.lastSummaryVisible;
}

/** 生成精简的未完成步骤续接摘要（供长会话恢复上下文时一键复制注入）。 */
export function formatUnfinishedPlanSummary(plan: BotGroupPlan, agentMap: ReadonlyMap<string, { name: string }>): string {
	const unfinished = plan.steps.filter((s) => s.status !== "passed" && s.status !== "skipped");
	if (unfinished.length === 0) return "";
	const lines = [`[活跃计划续接：${plan.title}]`, ...unfinished.map((s) => `- [${s.status}] ${s.title}（负责：@${agentMap.get(s.ownerAgentId)?.name ?? s.ownerAgentId}${s.worktreeBranch ? `，分支：${s.worktreeBranch}` : ""}）`)];
	return lines.join("\n");
}

/**
 * 为当前处于 running 且绑定了 sessionId 的群聊步骤生成稳定签名（`sid:0|sid:1`）。
 * 供 `selectAtom` 精确隔离流式渲染：只要没有被监听步骤从运行态变为完成态，签名字符串完全相同，零重渲染。
 */
export function computeWatchedSessionsSignature(sessionIds: readonly string[], isRunningFn: (sessionId: string) => boolean): string {
	if (sessionIds.length === 0) return "";
	return sessionIds.map((id) => `${id}:${isRunningFn(id) ? "1" : "0"}`).join("|");
}

export type EvaluateAutoHandoffResult = { action: "none" } | { action: "blocked"; reason: "recursive" | "limit" | "stopped" | "not_running" | "duplicate" | "round_limit" | "self" | "disallowed_route" } | { action: "handoff"; targetAgentId: string; targetStepId?: string; prompt: string; nextPlan: BotGroupPlan };

/**
 * 评估已完成步骤的回复是否应交接给下一个成员（融合 Orca 防误唤醒/幂等/止损水位线 + PiBot 防递归/轮次上限 + Reman watching/allowlist）：
 * - 优先识别回复中的 `@成员名`（已屏蔽代码块/行内代码/引用块）；
 * - 若未点名任何成员，优先回退到依赖已满足的 ready 步骤，再回退到群内 `watchingMemberIds` 关注成员；
 * - 若传入 `group`，强校验 `canHandoffBetween` 协作路由白名单。
 */
export function evaluateAutoHandoff(
	plan: BotGroupPlan,
	input: {
		sequence: number;
		speakerAgentId: string;
		replyText: string;
		members: readonly { id: string; name: string }[];
		group?: Pick<BotGroup, "coordinatorAgentId" | "watchingMemberIds" | "handoffMode" | "handoffAllow">;
		depth?: number;
		usedDelegations?: number;
		now?: number;
	},
): EvaluateAutoHandoffResult {
	const guard = canDelegateTask({ depth: input.depth ?? 0, usedCount: input.usedDelegations ?? 0 });
	if (!guard.allowed) return { action: "blocked", reason: guard.reason };

	const mentioned = extractMentionedMemberIds(input.replyText, input.members, input.speakerAgentId);
	const ready = getReadyPlanSteps(plan);
	let targetAgentId: string | undefined;
	let targetStep: BotGroupPlanStep | undefined;

	if (mentioned.length > 0) {
		targetAgentId = mentioned[0];
		targetStep = ready.find((s) => s.ownerAgentId === targetAgentId);
		if (input.group && !canHandoffBetween(input.group, input.speakerAgentId, targetAgentId)) {
			return { action: "blocked", reason: "disallowed_route" };
		}
	} else {
		const isAllowedRoute = (id: string) => !input.group || canHandoffBetween(input.group, input.speakerAgentId, id);
		let hasDisallowedCandidate = false;

		for (const step of ready) {
			if (isAllowedRoute(step.ownerAgentId)) {
				targetStep = step;
				targetAgentId = step.ownerAgentId;
				break;
			}
			hasDisallowedCandidate = true;
		}

		if (!targetAgentId && input.group?.watchingMemberIds?.length) {
			const memberIdSet = new Set(input.members.map((m) => m.id));
			for (const id of input.group.watchingMemberIds) {
				if (id === input.speakerAgentId || !memberIdSet.has(id)) continue;
				if (isAllowedRoute(id)) {
					targetAgentId = id;
					break;
				}
				hasDisallowedCandidate = true;
			}
		}

		if (!targetAgentId) {
			return hasDisallowedCandidate ? { action: "blocked", reason: "disallowed_route" } : { action: "none" };
		}
	}

	const reserved = reserveGroupHandoff(plan, { sequence: input.sequence, speakerId: input.speakerAgentId, targetId: targetAgentId }, input.now);
	if (!reserved.allowed) return { action: "blocked", reason: reserved.reason };

	const prompt = targetStep ? `[执行计划交接] ${targetStep.title}\n请完成该步骤并给出验收结果与产出路径。` : `[群聊协作交接]\n来自上一位成员的回复：\n${input.replyText.slice(0, 1200)}`;
	return { action: "handoff", targetAgentId, ...(targetStep ? { targetStepId: targetStep.id } : {}), prompt, nextPlan: reserved.plan };
}

export type ParseCoordinatorPlanResult = { ok: true; plan: BotGroupPlan } | { ok: false; error: "no_block" | "invalid_json" | "empty_steps" };

/**
 * 从统筹智能体回复中解析 ```pideck-plan ... ``` JSON 计划块并转换为 BotGroupPlan。
 * owner 字段兼容智能体 id 与展示名（去掉可选前缀 `@`）；未知成员回退群统筹。
 */
export function parseCoordinatorPlan(replyText: string, group: { id: string; name: string; coordinatorAgentId: string; maxAutoRounds: number }, members: readonly { id: string; name: string }[], now = Date.now()): ParseCoordinatorPlanResult {
	const match = /```pideck-plan\s*([\s\S]*?)```/i.exec(replyText);
	if (!match) return { ok: false, error: "no_block" };
	let raw: unknown;
	try {
		raw = JSON.parse(match[1].trim());
	} catch {
		return { ok: false, error: "invalid_json" };
	}
	const record = typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
	const rawSteps = record && Array.isArray(record.steps) ? record.steps : Array.isArray(raw) ? raw : [];
	if (rawSteps.length === 0) return { ok: false, error: "empty_steps" };

	const resolveOwner = (value: unknown): string => {
		const rawOwner = typeof value === "string" ? value.trim().replace(/^@/, "") : "";
		if (!rawOwner) return group.coordinatorAgentId;
		const byId = members.find((m) => m.id === rawOwner);
		if (byId) return byId.id;
		const byName = members.find((m) => m.name.trim() === rawOwner);
		if (byName) return byName.id;
		return group.coordinatorAgentId;
	};

	const allocatedIds = new Set<string>();
	const explicitIds = new Set<string>();
	for (const entry of rawSteps) {
		if (typeof entry !== "object" || entry === null || Array.isArray(entry)) continue;
		const item = entry as Record<string, unknown>;
		const rawId = typeof item.title === "string" && item.title.trim() && typeof item.id === "string" ? item.id.trim() : "";
		if (rawId) explicitIds.add(rawId);
	}
	const pickUniqueId = (base: string, allowExact: boolean): string => {
		if (!allocatedIds.has(base) && (allowExact || !explicitIds.has(base))) {
			allocatedIds.add(base);
			return base;
		}
		let suffix = 2;
		while (allocatedIds.has(`${base}-${suffix}`) || explicitIds.has(`${base}-${suffix}`)) suffix++;
		const unique = `${base}-${suffix}`;
		allocatedIds.add(unique);
		return unique;
	};

	const steps: Array<{ id: string; title: string; ownerAgentId: string; dependsOn: string[]; parallel?: boolean; deliverables?: string[]; worktreeBranch?: string }> = [];
	rawSteps.forEach((entry, idx) => {
		if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return;
		const item = entry as Record<string, unknown>;
		const title = typeof item.title === "string" ? item.title.trim() : "";
		if (!title) return;
		const rawId = typeof item.id === "string" ? item.id.trim() : "";
		const id = rawId ? pickUniqueId(rawId, true) : pickUniqueId(`step-${idx + 1}`, false);
		const dependsOn = Array.isArray(item.dependsOn) ? item.dependsOn.filter((dep): dep is string => typeof dep === "string" && dep.trim().length > 0).map((dep) => dep.trim()) : [];
		const deliverables = Array.isArray(item.deliverables) ? item.deliverables.filter((d): d is string => typeof d === "string" && d.trim().length > 0).map((d) => d.trim()) : undefined;
		const worktreeBranch = typeof item.worktreeBranch === "string" && item.worktreeBranch.trim() ? item.worktreeBranch.trim() : undefined;
		steps.push({
			id,
			title,
			ownerAgentId: resolveOwner(item.owner ?? item.ownerAgentId),
			dependsOn,
			...(item.parallel === true ? { parallel: true } : {}),
			...(deliverables?.length ? { deliverables } : {}),
			...(worktreeBranch ? { worktreeBranch } : {}),
		});
	});
	if (steps.length === 0) return { ok: false, error: "empty_steps" };

	const validIds = new Set(steps.map((s) => s.id));
	const sanitizedSteps = steps.map((s) => ({
		...s,
		dependsOn: Array.from(new Set(s.dependsOn.filter((dep) => dep !== s.id && validIds.has(dep)))),
	}));

	const dependents = new Map<string, string[]>(sanitizedSteps.map((s) => [s.id, []]));
	for (const s of sanitizedSteps) {
		for (const dep of s.dependsOn) dependents.get(dep)?.push(s.id);
	}
	const visitState = new Map<string, 0 | 1 | 2>();
	const removedDeps = new Map<string, Set<string>>();
	const breakCycles = (u: string) => {
		visitState.set(u, 1);
		for (const v of dependents.get(u) ?? []) {
			const vState = visitState.get(v) ?? 0;
			if (vState === 1) {
				const set = removedDeps.get(v) ?? new Set<string>();
				set.add(u);
				removedDeps.set(v, set);
			} else if (vState === 0) breakCycles(v);
		}
		visitState.set(u, 2);
	};
	for (const s of sanitizedSteps) {
		if ((visitState.get(s.id) ?? 0) === 0) breakCycles(s.id);
	}
	const dagSteps =
		removedDeps.size === 0
			? sanitizedSteps
			: sanitizedSteps.map((s) => {
					const drop = removedDeps.get(s.id);
					return drop ? { ...s, dependsOn: s.dependsOn.filter((dep) => !drop.has(dep)) } : s;
				});

	const title = record && typeof record.title === "string" && record.title.trim() ? record.title.trim() : `${group.name} · 执行计划`;
	return {
		ok: true,
		plan: createGroupPlan({
			id: `plan-${now}`,
			groupId: group.id,
			title,
			maxAutoRounds: group.maxAutoRounds,
			steps: dagSteps,
			now,
		}),
	};
}

/** 返回当前所有依赖均已满足（passed/skipped）且尚未执行的步骤。 */
export function getReadyPlanSteps(plan: BotGroupPlan): BotGroupPlanStep[] {
	if (plan.status !== "running") return [];
	const done = new Set(plan.steps.filter((s) => s.status === "passed" || s.status === "skipped").map((s) => s.id));
	return plan.steps.filter((s) => s.status === "pending" && s.dependsOn.every((dep) => done.has(dep)));
}

/** 启动或继续计划；同时推进 sequence 越过之前的止损水位线。 */
export function startOrResumePlan(plan: BotGroupPlan, now = Date.now()): BotGroupPlan {
	if (plan.status === "completed") return plan;
	return {
		...plan,
		status: "running",
		sequence: Math.max(plan.sequence + 1, plan.stoppedThroughSequence + 1),
		updatedAt: now,
	};
}

/** 暂停计划（保留进度，允许后续从断点继续）。 */
export function pausePlan(plan: BotGroupPlan, now = Date.now()): BotGroupPlan {
	if (plan.status !== "running") return plan;
	return { ...plan, status: "paused", updatedAt: now };
}

/** 停止计划并抬高止损水位线，作废此前所有未落地的交接回调。 */
export function stopPlan(plan: BotGroupPlan, now = Date.now()): BotGroupPlan {
	return {
		...plan,
		status: "stopped",
		stoppedThroughSequence: Math.max(plan.stoppedThroughSequence, plan.sequence),
		updatedAt: now,
	};
}

export function transitionPlanStep(plan: BotGroupPlan, stepId: string, status: BotGroupStepStatus, note?: string, now = Date.now()): BotGroupPlan {
	const steps = plan.steps.map((step) => (step.id === stepId ? { ...step, status, ...(note !== undefined ? { note } : {}) } : step));
	const allFinished = steps.length > 0 && steps.every((s) => s.status === "passed" || s.status === "skipped");
	return {
		...plan,
		steps,
		status: allFinished ? "completed" : plan.status,
		updatedAt: now,
	};
}

/** 失败处置卡五选一：再试 / 缩小范围再试 / 跳过 / 换成员 / 人工放行。 */
export function resolveFailedStep(plan: BotGroupPlan, stepId: string, resolution: BotGroupStepResolution, options?: { newOwnerAgentId?: string; narrowNote?: string }, now = Date.now()): BotGroupPlan {
	const steps = plan.steps.map((step): BotGroupPlanStep => {
		if (step.id !== stepId) return step;
		switch (resolution) {
			case "retry":
				return { ...step, status: "pending", note: undefined };
			case "narrow":
				return { ...step, status: "pending", note: options?.narrowNote ?? "已缩小范围重试" };
			case "skip":
				return { ...step, status: "skipped", note: "已跳过" };
			case "reassign":
				return { ...step, status: "pending", ownerAgentId: options?.newOwnerAgentId ?? step.ownerAgentId, note: "已改派成员" };
			case "approve":
				return { ...step, status: "passed", note: "人工核验通过" };
		}
	});
	const allFinished = steps.length > 0 && steps.every((s) => s.status === "passed" || s.status === "skipped");
	return {
		...plan,
		steps,
		status: allFinished ? "completed" : plan.status,
		updatedAt: now,
	};
}

/**
 * 幂等交接守卫（融合 Orca 止损水位线 + handedOff 去重 + PiBot 自动来回上限）：
 * 返回 `{ allowed: false, reason }` 时调用方不得唤醒目标成员。
 */
export function reserveGroupHandoff(plan: BotGroupPlan, input: { sequence: number; speakerId: string; targetId: string }, now = Date.now()): { allowed: true; plan: BotGroupPlan } | { allowed: false; reason: "stopped" | "not_running" | "duplicate" | "round_limit" | "self" } {
	if (input.speakerId === input.targetId) return { allowed: false, reason: "self" };
	if (input.sequence <= plan.stoppedThroughSequence) return { allowed: false, reason: "stopped" };
	if (plan.status !== "running") return { allowed: false, reason: "not_running" };
	if (plan.autoRoundCount >= plan.maxAutoRounds) return { allowed: false, reason: "round_limit" };
	const key = `${input.sequence}:${input.speakerId}:${input.targetId}`;
	if (plan.handedOffKeys.includes(key)) return { allowed: false, reason: "duplicate" };
	return {
		allowed: true,
		plan: {
			...plan,
			autoRoundCount: plan.autoRoundCount + 1,
			handedOffKeys: [...plan.handedOffKeys, key],
			updatedAt: now,
		},
	};
}
