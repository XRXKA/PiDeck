import assert from "node:assert/strict";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

function loadBotGroups() {
	return loadTsCommonJs("src/renderer/src/utils/botGroups.ts");
}

test("normalizeBotGroup enforces minimum members, valid coordinator, and auto-round bounds", () => {
	const { normalizeBotGroup } = loadBotGroups();
	assert.equal(normalizeBotGroup({ id: "g1", name: "Solo", memberAgentIds: ["a"] }), null);

	const normalized = normalizeBotGroup({
		id: "g2",
		name: "  Dev Squad  ",
		memberAgentIds: ["a", "a", "b"],
		coordinatorAgentId: "missing",
		maxAutoRounds: 99,
	});
	assert.ok(normalized);
	assert.equal(normalized.name, "Dev Squad");
	assert.equal(JSON.stringify(normalized.memberAgentIds), JSON.stringify(["a", "b"]));
	assert.equal(normalized.coordinatorAgentId, "a");
	assert.equal(normalized.maxAutoRounds, 30);
});

test("extractMentionedMemberIds ignores mentions inside code blocks, inline code, and blockquotes", () => {
	const { extractMentionedMemberIds } = loadBotGroups();
	const members = [
		{ id: "dev", name: "全栈开发" },
		{ id: "qa", name: "测试工程师" },
		{ id: "rev", name: "代码审查员" },
	];
	const reply = ["已完成实现，请 @测试工程师 复验。", "```md", "不要唤醒 @代码审查员", "```", "行内 `@代码审查员` 也不该唤醒。", "> 引用里的 @代码审查员 同样忽略。", "另外我自己 @全栈开发 也不该自唤醒。"].join("\n");

	assert.equal(JSON.stringify(extractMentionedMemberIds(reply, members, "dev")), JSON.stringify(["qa"]));
});

test("buildGroupCollaborationPrompt formats coordinator, roles, and round cap", () => {
	const { buildGroupCollaborationPrompt } = loadBotGroups();
	const prompt = buildGroupCollaborationPrompt(
		{
			id: "g1",
			name: "轻量开发组",
			description: "修 bug 并复测",
			memberAgentIds: ["dev", "qa"],
			coordinatorAgentId: "dev",
			maxAutoRounds: 15,
			createdAt: 1,
			updatedAt: 1,
		},
		[
			{ id: "dev", name: "全栈开发", description: "负责实现" },
			{ id: "qa", name: "测试工程师", description: "负责验证" },
		],
	);
	assert.match(prompt, /\[群聊协作：轻量开发组\]/);
	assert.match(prompt, /统筹：全栈开发/);
	assert.match(prompt, /自动来回上限：15 轮/);
	assert.match(prompt, /@全栈开发（统筹）：负责实现/);
	assert.match(prompt, /@测试工程师：负责验证/);
});

test("usesStandaloneClonePolicy detects ext-docs/ason-cli and sanitizeBranchInput preserves valid Issue branch names", () => {
	const { usesStandaloneClonePolicy, sanitizeBranchInput } = loadBotGroups();
	assert.equal(usesStandaloneClonePolicy({ name: "ext-docs" }), true);
	assert.equal(usesStandaloneClonePolicy({ path: "D:\\GithubProject\\sonic\\ext-docs" }), true);
	assert.equal(usesStandaloneClonePolicy({ path: "D:\\GithubProject\\sonic\\workspaces\\ason-cli\\ason-cli-ASON-750-fix" }), true);
	assert.equal(usesStandaloneClonePolicy({ name: "PiDeck", path: "D:\\GithubProject\\PiDeck\\PiDeck" }), false);

	assert.equal(sanitizeBranchInput("  bugfix/ASON-750  "), "bugfix/ASON-750");
	assert.equal(sanitizeBranchInput("dev/ASON-123"), "dev/ASON-123");
	assert.equal(sanitizeBranchInput("bad branch name", "fallback"), "fallback");
	assert.equal(sanitizeBranchInput("foo..bar", "fallback"), "fallback");
	assert.equal(sanitizeBranchInput("foo/", "fallback"), "fallback");
});
