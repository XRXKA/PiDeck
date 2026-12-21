/**
 * 缓存过期前整理策略（借鉴 Reman `src/members/idleCompaction.ts`，纯函数无 IO）：
 * 仅做触发时机评估与参数归一化；实际压缩动作仍走既有 pi 会话指令通道，不由宿主直接改写 JSONL。
 */

export type IdleCompactionConfig = {
	enabled: boolean;
	/** 下一次请求估算输入达到该 token 数才建议整理。 */
	tokens: number;
	/** 停止运行满多少分钟才建议整理（赶在上游 prompt cache 失效前）。 */
	idleMinutes: number;
};

export const DEFAULT_IDLE_COMPACTION: IdleCompactionConfig = {
	enabled: false,
	tokens: 200_000,
	idleMinutes: 55,
};

export const MIN_IDLE_COMPACTION_TOKENS = 80_000;
export const MAX_IDLE_COMPACTION_TOKENS = 1_000_000;
export const MIN_IDLE_COMPACTION_MINUTES = 3;
export const MAX_IDLE_COMPACTION_MINUTES = 24 * 60;

export function normalizeIdleCompactionConfig(raw: Partial<IdleCompactionConfig> | undefined): IdleCompactionConfig {
	const rawTokens = typeof raw?.tokens === "number" && Number.isFinite(raw.tokens) ? Math.round(raw.tokens) : DEFAULT_IDLE_COMPACTION.tokens;
	const rawMinutes = typeof raw?.idleMinutes === "number" && Number.isFinite(raw.idleMinutes) ? Math.round(raw.idleMinutes) : DEFAULT_IDLE_COMPACTION.idleMinutes;
	return {
		enabled: raw?.enabled === true,
		tokens: Math.min(MAX_IDLE_COMPACTION_TOKENS, Math.max(MIN_IDLE_COMPACTION_TOKENS, rawTokens)),
		idleMinutes: Math.min(MAX_IDLE_COMPACTION_MINUTES, Math.max(MIN_IDLE_COMPACTION_MINUTES, rawMinutes)),
	};
}

export type IdleCompactionCheckResult = { shouldCompact: true } | { shouldCompact: false; reason: "disabled" | "running" | "waiting_approval" | "already_triggered" | "below_threshold" | "not_idle_enough" };

/**
 * 评估是否应在缓存过期前提示整理上下文（每轮运行结束后只有一次机会）。
 * 等待审批视为运行中，绝不在等待人工确认期间触发。
 */
export function evaluateIdleCompaction(
	config: IdleCompactionConfig,
	state: {
		isRunning: boolean;
		isWaitingApproval: boolean;
		inputTokens: number;
		lastRunEndedAt: number | null;
		now: number;
		alreadyTriggeredForLastRun: boolean;
	},
): IdleCompactionCheckResult {
	if (!config.enabled) return { shouldCompact: false, reason: "disabled" };
	if (state.isRunning) return { shouldCompact: false, reason: "running" };
	if (state.isWaitingApproval) return { shouldCompact: false, reason: "waiting_approval" };
	if (state.alreadyTriggeredForLastRun) return { shouldCompact: false, reason: "already_triggered" };
	if (state.lastRunEndedAt === null) return { shouldCompact: false, reason: "not_idle_enough" };
	if (state.inputTokens < config.tokens) return { shouldCompact: false, reason: "below_threshold" };
	const elapsedMs = state.now - state.lastRunEndedAt;
	if (elapsedMs < config.idleMinutes * 60_000) return { shouldCompact: false, reason: "not_idle_enough" };
	return { shouldCompact: true };
}
