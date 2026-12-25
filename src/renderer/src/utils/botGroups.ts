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
	const isValidBranchName = (value: string): boolean => {
		if (!value || value === "@" || value.startsWith("-") || value.startsWith("/") || value.endsWith("/") || value.endsWith(".")) {
			return false;
		}
		if (/^(?:HEAD|FETCH_HEAD|ORIG_HEAD|MERGE_HEAD|CHERRY_PICK_HEAD|REVERT_HEAD|BISECT_HEAD)$/.test(value)) {
			return false;
		}
		if (/\s|\.\.|@\{|[\x00-\x1f\x7f~^:?*[\\]/.test(value)) {
			return false;
		}
		return value.split("/").every((part) => part.length > 0 && !part.startsWith(".") && !part.endsWith(".") && !part.endsWith(".lock"));
	};
	if (!isValidBranchName(trimmed)) return fallback;
	const truncated = trimmed.slice(0, 120);
	return isValidBranchName(truncated) ? truncated : fallback;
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

const MENTION_LEFT_BOUNDARY_RE = /[\s(（)）\[【\]】「『」』{｛}｝<《>》"'“‘”’、,，。；;：:!！?？—–…]/;
const MENTION_RIGHT_BOUNDARY_RE = /[\s)）\]】」』}｝>》"'”’、,，。；;：:!！?？—–…]/;

function maskNonNewlines(segment: string): string {
	return segment.replace(/[^\r\n]/g, " ");
}

function maskInlineCodeSpans(segment: string): string {
	if (!segment.includes("`")) return segment;
	let out = "";
	let i = 0;
	while (i < segment.length) {
		if (segment[i] !== "`") {
			const next = segment.indexOf("`", i);
			if (next === -1) {
				out += segment.slice(i);
				break;
			}
			out += segment.slice(i, next);
			i = next;
		}
		let backslashes = 0;
		for (let b = i - 1; b >= 0 && segment[b] === "\\"; b--) backslashes++;
		if (backslashes % 2 === 1) {
			out += "`";
			i++;
			continue;
		}
		let tickEnd = i;
		while (tickEnd < segment.length && segment[tickEnd] === "`") tickEnd++;
		const tickLen = tickEnd - i;
		let search = tickEnd;
		let closeEnd = -1;
		while (search < segment.length) {
			const idx = segment.indexOf("`", search);
			if (idx === -1) break;
			let runEnd = idx;
			while (runEnd < segment.length && segment[runEnd] === "`") runEnd++;
			if (runEnd - idx === tickLen) {
				closeEnd = runEnd;
				break;
			}
			search = runEnd;
		}
		if (closeEnd !== -1) {
			out += maskNonNewlines(segment.slice(i, closeEnd));
			i = closeEnd;
		} else {
			out += segment.slice(i, tickEnd);
			i = tickEnd;
		}
	}
	return out;
}

/**
 * 屏蔽 Markdown 围栏代码块、行内代码与引用块（等长空格占位），
 * 避免 Bot 回复中引用代码示例或他人发言时误触发 `@成员名` 交接。
 */
export function blankMarkdownCodeAndQuotes(markdown: string): string {
	if (!markdown) return markdown;
	const lineRe = /[^\r\n]*(?:\r\n|\n|\r|$)/g;
	const out: string[] = [];
	let paragraph = "";
	let openFenceChar = "";
	let openFenceLen = 0;

	const flushParagraph = () => {
		if (!paragraph) return;
		out.push(maskInlineCodeSpans(paragraph));
		paragraph = "";
	};

	for (;;) {
		const match = lineRe.exec(markdown);
		if (!match || match[0].length === 0) break;
		const fullLine = match[0];
		const eolMatch = /(\r\n|\n|\r)$/.exec(fullLine);
		const eol = eolMatch ? eolMatch[0] : "";
		const content = eol ? fullLine.slice(0, fullLine.length - eol.length) : fullLine;

		if (openFenceChar) {
			out.push(maskNonNewlines(content) + eol);
			const closeMatch = /^[ \t]{0,3}(`{3,}|~{3,})[ \t]*$/.exec(content);
			if (closeMatch && closeMatch[1][0] === openFenceChar && closeMatch[1].length >= openFenceLen) {
				openFenceChar = "";
				openFenceLen = 0;
			}
			continue;
		}

		if (/^[ \t]*>/.test(content)) {
			flushParagraph();
			out.push(maskNonNewlines(content) + eol);
			continue;
		}

		const openMatch = /^[ \t]{0,3}(`{3,}|~{3,})(.*)$/.exec(content);
		if (openMatch && (openMatch[1][0] !== "`" || !openMatch[2].includes("`"))) {
			flushParagraph();
			openFenceChar = openMatch[1][0];
			openFenceLen = openMatch[1].length;
			out.push(maskNonNewlines(content) + eol);
			continue;
		}

		if (/^[ \t]*$/.test(content)) {
			flushParagraph();
			out.push(fullLine);
			continue;
		}

		paragraph += fullLine;
	}
	flushParagraph();
	return out.join("");
}

function isValidMentionLeft(text: string, atIndex: number): boolean {
	if (atIndex === 0) return true;
	return MENTION_LEFT_BOUNDARY_RE.test(text[atIndex - 1]);
}

function isValidMentionRight(text: string, endIndex: number): boolean {
	if (endIndex === text.length) return true;
	const next = text[endIndex];
	if (next === ".") {
		return endIndex + 1 === text.length || !/[A-Za-z0-9]/.test(text[endIndex + 1]);
	}
	return MENTION_RIGHT_BOUNDARY_RE.test(next);
}

/**
 * 从回复文本中提取被 `@成员名` 点名的成员 id（已屏蔽代码与引用块、按出现顺序去重、排除发言者自身）。
 */
export function extractMentionedMemberIds(reply: string, members: readonly { id: string; name: string }[], speakerId?: string): string[] {
	if (!reply.includes("@")) return [];
	const cleaned = blankMarkdownCodeAndQuotes(reply);
	const candidates = members
		.map((m) => ({ id: m.id, name: m.name.trim() }))
		.filter((m) => m.name.length > 0)
		.sort((a, b) => b.name.length - a.name.length);
	if (candidates.length === 0) return [];

	const found: string[] = [];
	const seen = new Set<string>();
	let pos = 0;
	while (pos < cleaned.length) {
		const atIdx = cleaned.indexOf("@", pos);
		if (atIdx === -1) break;
		if (!isValidMentionLeft(cleaned, atIdx)) {
			pos = atIdx + 1;
			continue;
		}
		let matched: { id: string; end: number } | null = null;
		for (const candidate of candidates) {
			const end = atIdx + 1 + candidate.name.length;
			if (end <= cleaned.length && cleaned.startsWith(candidate.name, atIdx + 1) && isValidMentionRight(cleaned, end)) {
				matched = { id: candidate.id, end };
				break;
			}
		}
		if (matched) {
			if (matched.id !== speakerId && !seen.has(matched.id)) {
				seen.add(matched.id);
				found.push(matched.id);
			}
			pos = matched.end;
		} else {
			pos = atIdx + 1;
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
