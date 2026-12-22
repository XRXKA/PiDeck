import type { ComposerAgentMode } from "./types";

/**
 * 组合输入模式（计划 / 目标）的隐藏标记 —— 主进程与渲染层共用的唯一字面量来源。
 *
 * 实现载体：renderer 把标记塞进 `agentMessage`（用户可见消息保持原文），pi 内置扩展
 * `pi-deck-plan-mode` / `pi-deck-goal-mode` 在 input 事件里识别、剥掉标记并切换到对应工具集。
 *
 * 为什么放在 shared：主进程在**发送边界**要用同一份字面量做兜底（远端会话没注入对应扩展时，
 * 标记没人识别 ⇒ 原文进 prompt 且只读不生效）。两边各写一份字符串，第一次改名就会让兜底静默失效。
 */
export const PI_DECK_PLAN_MODE_MARKER = "__PI_DECK_PLAN_MODE__";
export const PI_DECK_GOAL_MODE_MARKER = "__PI_DECK_GOAL_MODE__";

export type ComposerPromptSubmission = {
	/** 用户在 PiDeck 时间线里看到的原始消息，不能包含桌面端内部控制标记。 */
	message: string;
	/** 仅发给 pi agent/extension 的隐藏消息，用于触发桌面端专属模式。 */
	agentMessage?: string;
};

/**
 * 构造发送给主进程/agent 的 composer 快照（纯函数，主进程自动化与渲染层共用）。
 * Plan / Goal 模式依赖 PiDeck 内置 extension 在 pi 的 input 事件里识别隐藏标记；
 * 用户可见消息保持原文，避免会话时间线出现实现细节或控制 token。
 */
export function buildComposerPromptSubmission(message: string, mode: ComposerAgentMode): ComposerPromptSubmission {
	const trimmed = message.trim();
	// 斜线命令原样发送，让 pi 解析执行——plan/goal 模式下也能用 /plan off、/goal pause。
	// 否则隐藏标记前缀会把命令变成普通消息发给 LLM。
	if (trimmed.startsWith("/")) return { message };

	if (mode === "plan") {
		const visibleInstruction = trimmed || "请根据已附加的图片或上下文先制定实施计划。";
		return {
			message,
			agentMessage: [PI_DECK_PLAN_MODE_MARKER, visibleInstruction, "", "请先只做只读分析，不要修改文件。最后必须输出以 `Plan:` 开头的编号计划，格式如下：", "Plan:", "1. 第一步", "2. 第二步"].join("\n"),
		};
	}

	if (mode === "goal") {
		const visibleInstruction = trimmed || "请继续当前目标。";
		return {
			message,
			agentMessage: [PI_DECK_GOAL_MODE_MARKER, visibleInstruction].join("\n"),
		};
	}

	return { message };
}

/**
 * 标记 → 负责它的内置扩展。顺序即检测顺序；`mode` 只用于状态回退与日志。
 *
 * 新增第三种模式时在这里加一行即可：渲染层负责生成标记，主进程负责「扩展没注入就剥标记」。
 */
export const PI_DECK_MODE_MARKER_EXTENSIONS = [
	{ marker: PI_DECK_PLAN_MODE_MARKER, extension: "pi-deck-plan-mode.ts", mode: "plan" },
	{ marker: PI_DECK_GOAL_MODE_MARKER, extension: "pi-deck-goal-mode.ts", mode: "goal" },
] as const;

export type PiDeckComposerMode = (typeof PI_DECK_MODE_MARKER_EXTENSIONS)[number]["mode"];
