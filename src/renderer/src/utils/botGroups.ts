/**
 * 多智能体群聊协作（Bot Groups）的纯契约与策略函数：
 * - 借鉴 PiBot：内置协作模板、统筹（coordinator）+ 成员分工、自动来回轮次上限（1–30）与计划驱动协作。
 * - 借鉴 Orca：提取 `@成员名` 交接前先屏蔽围栏代码块 / 行内代码 / 引用块，避免误唤醒。
 */

import { BOT_GROUP_DEFAULT_MAX_AUTO_ROUNDS, BOT_GROUP_MAX_AUTO_ROUNDS, BOT_GROUP_MIN_AUTO_ROUNDS, BOT_GROUP_MIN_MEMBERS, type BotGroup, type BotGroupHandoffMode } from "../../../shared/types/botGroups";

export { BOT_GROUP_DEFAULT_MAX_AUTO_ROUNDS, BOT_GROUP_MAX_AUTO_ROUNDS, BOT_GROUP_MIN_AUTO_ROUNDS, BOT_GROUP_MIN_MEMBERS, type BotGroup, type BotGroupHandoffMode };

export type BotGroupTemplateId = "dev-lite" | "research-writing";

export type BotGroupTemplate = {
	id: BotGroupTemplateId;
	nameKey: "botGroups.template.devLite.name" | "botGroups.template.researchWriting.name";
	descKey: "botGroups.template.devLite.desc" | "botGroups.template.researchWriting.desc";
	memberRoles: readonly { roleName: string; promptHint: string }[];
	defaultMaxAutoRounds: number;
};

export const BOT_GROUP_TEMPLATES: readonly BotGroupTemplate[] = [
	{
		id: "dev-lite",
		nameKey: "botGroups.template.devLite.name",
		descKey: "botGroups.template.devLite.desc",
		memberRoles: [
			{ roleName: "全栈开发", promptHint: "负责拆解方案与端到端实现" },
			{ roleName: "测试工程师", promptHint: "负责边界用例、复现与回归验证" },
			{ roleName: "代码审查员", promptHint: "负责只读审查改动与风险把关" },
		],
		defaultMaxAutoRounds: 20,
	},
	{
		id: "research-writing",
		nameKey: "botGroups.template.researchWriting.name",
		descKey: "botGroups.template.researchWriting.desc",
		memberRoles: [
			{ roleName: "研究员", promptHint: "负责资料检索、交叉核验与出处整理" },
			{ roleName: "写作编辑", promptHint: "负责结构化撰写与语言打磨" },
		],
		defaultMaxAutoRounds: 12,
	},
];

export function clampMaxAutoRounds(value: unknown): number {
	const num = typeof value === "number" && Number.isFinite(value) ? Math.round(value) : BOT_GROUP_DEFAULT_MAX_AUTO_ROUNDS;
	return Math.min(BOT_GROUP_MAX_AUTO_ROUNDS, Math.max(BOT_GROUP_MIN_AUTO_ROUNDS, num));
}

/** 将群聊/步骤标识清洗为合法的 Git 分支名片段（`bot/<group>/<step>`）。 */
export function buildStepWorktreeBranch(groupId: string, stepId: string): string {
	const clean = (raw: string) =>
		raw
			.toLowerCase()
			.replace(/[^a-z0-9-_]+/g, "-")
			.replace(/^-+|-+$/g, "")
			.slice(0, 28) || "task";
	return `bot/${clean(groupId)}/${clean(stepId)}`;
}

/** 校验并归一化用户手填的分支名（保留 `/`、`-`、`_`、`.` 以兼容 `bugfix/ASON-750`、`dev/ASON-456` 等命名）。 */
export function sanitizeBranchInput(raw: string, fallback = ""): string {
	const trimmed = raw.trim();
	if (!trimmed) return fallback;
	if (/\s|\.\.|[\x00-\x1f\x7f~^:?*[\\]/.test(trimmed) || trimmed.startsWith("-") || trimmed.endsWith("/") || trimmed.endsWith(".lock")) {
		return fallback;
	}
	return trimmed.slice(0, 120);
}

const STANDALONE_CLONE_REPO_RE = /^(ext-docs|ason-cli)(-|$)/i;

/**
 * 判定仓库是否遵循独立本地克隆规范（`git clone --reference-if-able`）：
 * 对 `ext-docs` / `ason-cli` 禁止直接调用 `git.worktreeCreate`（以免破坏主仓锁 `main` 与分支/目录约定）。
 */
export function usesStandaloneClonePolicy(project: { name?: string; path?: string } | undefined): boolean {
	if (!project) return false;
	const name = (project.name ?? "").trim();
	if (name && STANDALONE_CLONE_REPO_RE.test(name)) return true;
	const normalizedPath = (project.path ?? "").trim().replace(/[\\/]+$/, "");
	const base = normalizedPath.split(/[\\/]/).pop() ?? "";
	return base.length > 0 && STANDALONE_CLONE_REPO_RE.test(base);
}

export function normalizeBotGroup(raw: unknown): BotGroup | null {
	if (typeof raw !== "object" || raw === null) return null;
	const item = raw as Record<string, unknown>;
	const id = typeof item.id === "string" ? item.id.trim() : "";
	const name = typeof item.name === "string" ? item.name.trim() : "";
	if (!id || !name) return null;
	const memberIds = Array.isArray(item.memberAgentIds) ? Array.from(new Set(item.memberAgentIds.filter((v): v is string => typeof v === "string" && v.trim().length > 0))) : [];
	if (memberIds.length < BOT_GROUP_MIN_MEMBERS) return null;
	const rawCoordinator = typeof item.coordinatorAgentId === "string" ? item.coordinatorAgentId : "";
	const coordinatorAgentId = memberIds.includes(rawCoordinator) ? rawCoordinator : memberIds[0];
	const memberSet = new Set(memberIds);
	const watchingMemberIds = Array.isArray(item.watchingMemberIds) ? Array.from(new Set(item.watchingMemberIds.filter((v): v is string => typeof v === "string" && memberSet.has(v)))) : [];
	const handoffMode: BotGroupHandoffMode | undefined = item.handoffMode === "coordinator-hub" || item.handoffMode === "all-members" || item.handoffMode === "allowlist" ? item.handoffMode : undefined;
	const now = Date.now();
	return {
		id,
		name,
		description: typeof item.description === "string" ? item.description.trim() : "",
		memberAgentIds: memberIds,
		coordinatorAgentId,
		...(watchingMemberIds.length > 0 ? { watchingMemberIds } : {}),
		...(handoffMode ? { handoffMode } : {}),
		maxAutoRounds: clampMaxAutoRounds(item.maxAutoRounds),
		createdAt: typeof item.createdAt === "number" && Number.isFinite(item.createdAt) ? item.createdAt : now,
		updatedAt: typeof item.updatedAt === "number" && Number.isFinite(item.updatedAt) ? item.updatedAt : now,
	};
}

/**
 * 交接路由权限判定（借鉴 Reman `directMessage.allow`）：
 * - 未配置或 `coordinator-hub`（默认）：统筹可与所有成员互通，非统筹成员只能交接给统筹；
 * - `all-members`：群内所有成员两两互通；
 * - `allowlist`：仅允许 `handoffAllow[speakerId]` 中显式列出的目标。
 */
export function canHandoffBetween(group: Pick<BotGroup, "coordinatorAgentId" | "handoffMode" | "handoffAllow">, speakerId: string, targetId: string): boolean {
	if (!speakerId || !targetId || speakerId === targetId) return false;
	const mode = group.handoffMode ?? "coordinator-hub";
	if (mode === "all-members") return true;
	if (mode === "allowlist") {
		const allowed = group.handoffAllow?.[speakerId] ?? [];
		return allowed.includes(targetId);
	}
	return speakerId === group.coordinatorAgentId || targetId === group.coordinatorAgentId;
}

/**
 * 屏蔽 Markdown 围栏代码块、行内代码与引用块（等长空格占位），
 * 避免 Bot 回复中引用代码示例或他人发言时误触发 `@成员名` 交接。
 */
export function blankMarkdownCodeAndQuotes(markdown: string): string {
	if (!markdown.includes("@")) return markdown;
	const mask = (segment: string) => segment.replace(/[^\n]/g, " ");
	let result = markdown.replace(/```[\s\S]*?```/g, mask);
	result = result.replace(/~~~[\s\S]*?~~~/g, mask);
	result = result.replace(/`[^`\n]+`/g, mask);
	result = result.replace(/^>.*$/gm, mask);
	return result;
}

/**
 * 从回复文本中提取被 `@成员名` 点名的成员 id（已屏蔽代码与引用块、去重、排除发言者自身）。
 */
export function extractMentionedMemberIds(reply: string, members: readonly { id: string; name: string }[], speakerId?: string): string[] {
	if (!reply.includes("@")) return [];
	const cleaned = blankMarkdownCodeAndQuotes(reply);
	const found: string[] = [];
	const seen = new Set<string>();
	const sorted = [...members].sort((a, b) => b.name.length - a.name.length);
	for (const member of sorted) {
		if (!member.name.trim() || member.id === speakerId || seen.has(member.id)) continue;
		const escaped = member.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
		const re = new RegExp(`(?:^|[\\s(（,，。；;：:])${"@"}${escaped}(?=$|[\\s)）,，。；;：:!！?？])`);
		if (re.test(cleaned)) {
			seen.add(member.id);
			found.push(member.id);
		}
	}
	return found;
}

/** 生成发起群聊协作时交给统筹智能体的结构化说明（注入新会话草稿，由用户确认后发送）。 */
export function buildGroupCollaborationPrompt(group: BotGroup, memberNames: readonly { id: string; name: string; description?: string; norms?: readonly string[] }[]): string {
	const coordinator = memberNames.find((m) => m.id === group.coordinatorAgentId)?.name ?? group.coordinatorAgentId;
	const watchingSet = new Set(group.watchingMemberIds ?? []);
	const modeLabel = (group.handoffMode ?? "coordinator-hub") === "all-members" ? "全员互通" : (group.handoffMode ?? "coordinator-hub") === "allowlist" ? "按白名单互通" : "仅统筹与成员互通";
	const lines = [
		`[群聊协作：${group.name}]`,
		group.description ? `目标：${group.description}` : "",
		`统筹：${coordinator}`,
		`交接规则：${modeLabel}`,
		`自动来回上限：${group.maxAutoRounds} 轮`,
		"成员分工：",
		...memberNames.map((m) => {
			const tags: string[] = [];
			if (m.id === group.coordinatorAgentId) tags.push("统筹");
			if (watchingSet.has(m.id)) tags.push("关注全群");
			const tagText = tags.length > 0 ? `（${tags.join(" / ")}）` : "";
			const header = `- @${m.name}${tagText}${m.description ? `：${m.description}` : ""}`;
			const norms = (m.norms ?? []).map((n) => n.trim()).filter(Boolean);
			return norms.length > 0 ? `${header}\n  工作规范：${norms.join("；")}` : header;
		}),
		"",
		"请先输出可执行的结构化计划（经我确认后再开始执行），并附带如下 fenced JSON 块以便直接导入 PiDeck 计划卡：",
		"```pideck-plan",
		JSON.stringify(
			{
				title: `${group.name} 执行计划`,
				steps: [{ id: "step-1", title: "示例步骤", owner: coordinator, dependsOn: [], parallel: false, deliverables: ["验收说明"] }],
			},
			null,
			2,
		),
		"```",
	];
	return lines
		.filter((line) => line !== undefined)
		.join("\n")
		.replace(/\n{3,}/g, "\n\n");
}
