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

test("blankMarkdownCodeAndQuotes masks variable-length/unclosed fences, multi-backtick inline code, and indented blockquotes with equal length", () => {
	const { blankMarkdownCodeAndQuotes } = loadBotGroups();

	const samples = [
		// Variable-length backtick fence enclosing shorter backtick fence
		"前\n````md\n```js\n@代码审查员\n```\n````\n后 @测试工程师",
		// Variable-length tilde fence enclosing shorter tilde fence and backtick fence
		"前\n~~~~md\n~~~\n```js\n@代码审查员\n```\n~~~\n~~~~\n后 @测试工程师",
		// Unclosed backtick fence
		"前 @测试工程师\n```md\n@代码审查员\n未闭合内容",
		// Unclosed tilde fence
		"前 @测试工程师\n~~~txt\n@代码审查员\n未闭合",
		// Multi-backtick inline code (containing shorter and longer runs)
		"正常 ``代码 `@代码审查员` 结束`` 以及 ```三反引号 ``内嵌`` @代码审查员``` 与 @测试工程师",
		// Single-line 3-backtick span must NOT become an unclosed fence
		"行内 ```@代码审查员``` 后面的 @测试工程师 仍保留",
		// Indented blockquote and nested blockquote
		"  > 缩进引用 @代码审查员\n\t> > 嵌套引用 @代码审查员\n正文 @测试工程师",
		// Blockquote with opening fence must NOT swallow following line
		"> ```md\n正文 @测试工程师",
		// Escaped backtick must NOT mask following mention, even backslash count MUST mask
		"转义 \\`@测试工程师`\n\n双斜杠 \\\\`@代码审查员`",
		// Unclosed backtick in paragraph 1 must NOT swallow mention in paragraph 2
		"未闭合 ` 符号\n\n请 @测试工程师 看 `done`",
		// Input without @ should still be masked
		"```js\nconst a = 1;\n```\n  > quote\ninline `x`",
		// CRLF line endings preserved with exact length
		"前\r\n```js\r\n@代码审查员\r\n```\r\n  > @代码审查员\r\n@测试工程师",
		// Multi-line inline code inside single paragraph
		"请看 ``开始\n@代码审查员\n结束`` 后 @测试工程师",
		// Backtick fence with info string and 0-3 leading spaces
		"  ```ts\n  const x = '@代码审查员';\n  ```\n@测试工程师",
	];

	for (const sample of samples) {
		const masked = blankMarkdownCodeAndQuotes(sample);
		assert.equal(masked.length, sample.length, `length mismatch for: ${JSON.stringify(sample)}`);
		assert.equal(masked.replace(/[^\r\n]/g, ""), sample.replace(/[^\r\n]/g, ""), `newline mismatch for: ${JSON.stringify(sample)}`);
		assert.equal(masked.includes("@代码审查员"), false, `should mask @代码审查员 in: ${JSON.stringify(sample)}`);
	}

	assert.equal(blankMarkdownCodeAndQuotes("前 @测试工程师\n```md\n@代码审查员\n未闭合内容").includes("@测试工程师"), true);
	assert.equal(blankMarkdownCodeAndQuotes("行内 ```@代码审查员``` 后面的 @测试工程师 仍保留").includes("@测试工程师"), true);
	assert.equal(blankMarkdownCodeAndQuotes("  > 缩进引用 @代码审查员\n\t> > 嵌套引用 @代码审查员\n正文 @测试工程师").includes("@测试工程师"), true);
	assert.equal(blankMarkdownCodeAndQuotes("> ```md\n正文 @测试工程师").includes("@测试工程师"), true);
	assert.equal(blankMarkdownCodeAndQuotes("转义 \\`@测试工程师`\n\n双斜杠 \\\\`@代码审查员`").includes("@测试工程师"), true);
	assert.equal(blankMarkdownCodeAndQuotes("转义 \\`@测试工程师`\n\n双斜杠 \\\\`@代码审查员`").includes("@代码审查员"), false);
	assert.equal(blankMarkdownCodeAndQuotes("未闭合 ` 符号\n\n请 @测试工程师 看 `done`").includes("@测试工程师"), true);
	assert.equal(blankMarkdownCodeAndQuotes("```js\nconst a = 1;\n```\n  > quote\ninline `x`").includes("const"), false);
	assert.equal(blankMarkdownCodeAndQuotes("```js\nconst a = 1;\n```\n  > quote\ninline `x`").includes("quote"), false);
	assert.equal(blankMarkdownCodeAndQuotes("```js\nconst a = 1;\n```\n  > quote\ninline `x`").includes("`x`"), false);
	assert.equal(blankMarkdownCodeAndQuotes("请看 ``开始\n@代码审查员\n结束`` 后 @测试工程师").includes("@测试工程师"), true);
	assert.equal(blankMarkdownCodeAndQuotes("前\r\n```js\r\n@代码审查员\r\n```\r\n  > @代码审查员\r\n@测试工程师").includes("@测试工程师"), true);
});

test("extractMentionedMemberIds preserves appearance order, prefers longest overlapping name, rejects emails, and supports CJK/EN punctuation boundaries", () => {
	const { extractMentionedMemberIds } = loadBotGroups();

	// Appearance order & deduplication (regardless of name length or member array order)
	const orderedMembers = [
		{ id: "long", name: "超级长的全栈开发" },
		{ id: "qa", name: "测试" },
		{ id: "rev", name: "审查员" },
	];
	assert.equal(JSON.stringify(extractMentionedMemberIds("先请 @审查员，再 @测试，然后 @超级长的全栈开发，最后再 @审查员。", orderedMembers)), JSON.stringify(["rev", "qa", "long"]));

	// Overlapping prefix names: consume matched interval so shorter prefix is not double-matched
	const prefixMembers = [
		{ id: "dev", name: "Dev" },
		{ id: "dev-lead", name: "Dev Lead" },
		{ id: "dev-cn", name: "开发" },
		{ id: "dev-cn-lead", name: "开发主管" },
	];
	assert.equal(JSON.stringify(extractMentionedMemberIds("请 @Dev Lead 评审方案", prefixMembers)), JSON.stringify(["dev-lead"]));
	assert.equal(JSON.stringify(extractMentionedMemberIds("请 @Dev Lead 和 @Dev 一起看", prefixMembers)), JSON.stringify(["dev-lead", "dev"]));
	assert.equal(JSON.stringify(extractMentionedMemberIds("请 @Dev 和 @Dev Lead 一起看", prefixMembers)), JSON.stringify(["dev", "dev-lead"]));
	assert.equal(JSON.stringify(extractMentionedMemberIds("请 @开发主管 确认", prefixMembers)), JSON.stringify(["dev-cn-lead"]));
	// Speaker self-mention with longer overlapping name must consume interval and NOT falsely match shorter member
	assert.equal(JSON.stringify(extractMentionedMemberIds("我作为 @Dev Lead 负责统筹", prefixMembers, "dev-lead")), JSON.stringify([]));
	assert.equal(JSON.stringify(extractMentionedMemberIds("我作为 @Dev Lead 委托 @Dev 实现", prefixMembers, "dev-lead")), JSON.stringify(["dev"]));

	// Reject email addresses and non-standalone mentions
	const emailMembers = [
		{ id: "alice", name: "alice" },
		{ id: "dev", name: "Dev" },
	];
	assert.equal(JSON.stringify(extractMentionedMemberIds("联系 foo@alice、a.b@alice.com、user+tag@alice、https://example.com/@alice、mailto:@alice.com 以及 @Dev_2 和 @Dev-Team", emailMembers)), JSON.stringify([]));

	// Support Chinese/English punctuation and bracket boundaries
	const boundaryCases = ["(@alice)", "（@alice）", "[@alice]", "【@alice】", "「@alice」", "『@alice』", "“@alice”", "‘@alice’", '"@alice"', "'@alice'", "请 @alice、@Dev。", "结果——@alice，请看！", "Please review @alice.", "确认：@alice；", "(@alice)?"];
	for (const text of boundaryCases) {
		const res = extractMentionedMemberIds(text, emailMembers);
		assert.equal(res[0], "alice", `expected alice for boundary case: ${text}`);
	}
	assert.equal(JSON.stringify(extractMentionedMemberIds("请 @alice、@Dev。", emailMembers)), JSON.stringify(["alice", "dev"]));

	// Mentions inside variable-length fences / multi-backtick inline / indented quotes ignored
	const maskedReply = ["````md", "@alice", "```", "@Dev", "```", "````", "``inline `@alice` code``", "  > 引用 @alice", "真正点名 @Dev。"].join("\n");
	assert.equal(JSON.stringify(extractMentionedMemberIds(maskedReply, emailMembers)), JSON.stringify(["dev"]));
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

test("sanitizeBranchInput aligns with git check-ref-format --branch rules and guards truncation edges", () => {
	const { sanitizeBranchInput } = loadBotGroups();
	const fallback = "fallback";

	// Valid branch names remain unchanged (aside from outer whitespace trim and valid 120-char cap).
	const validCases = ["bugfix/ASON-750", "dev/ASON-123", "release/v1.2.3-rc.1", "feat/v1.2_beta", "main", "foo@bar", "foo{bar}", "foo.lockx", "foo.lock.bar", "foo/-bar", "feature/HEAD", "feature/中文分支", "a".repeat(120)];
	for (const branch of validCases) {
		assert.equal(sanitizeBranchInput(branch, fallback), branch, `expected valid branch: ${branch}`);
	}
	assert.equal(sanitizeBranchInput("  release/v1.2.3-rc.1  ", fallback), "release/v1.2.3-rc.1");
	assert.equal(sanitizeBranchInput("a".repeat(125), fallback), "a".repeat(120));

	// Invalid branch names fall back.
	const invalidCases = [
		"",
		"   ",
		"bad branch name",
		"foo\tbar",
		"foo\nbar",
		"foo\x00bar",
		"foo\x1fbar",
		"foo\x7fbar",
		"foo~bar",
		"foo^bar",
		"foo:bar",
		"foo?bar",
		"foo*bar",
		"foo[bar",
		"foo\\bar",
		"foo..bar",
		"-leading-dash",
		"/leading-slash",
		"trailing-slash/",
		"foo//bar",
		"trailing-dot.",
		"foo./bar",
		".leading-dot",
		"foo/.hidden",
		"foo/.",
		"foo/..",
		"foo.lock",
		"foo.lock/bar",
		"a/b.lock",
		"a/.lock/b",
		"@",
		"@{",
		"foo@{0}",
		"foo@{upstream}",
		"HEAD",
		"FETCH_HEAD",
		"ORIG_HEAD",
		"MERGE_HEAD",
		"CHERRY_PICK_HEAD",
		"REVERT_HEAD",
		"BISECT_HEAD",
		// Invalid suffix beyond 120 chars must still be rejected.
		`${"a".repeat(120)} bad`,
		`${"a".repeat(120)}..b`,
		`${"a".repeat(120)}@{0}`,
		// Valid input whose 120-char truncation produces an invalid trailing form must fall back.
		`${"a".repeat(119)}/b`,
		`${"a".repeat(119)}.b`,
		`${"a".repeat(115)}.locksmith`,
	];
	for (const branch of invalidCases) {
		assert.equal(sanitizeBranchInput(branch, fallback), fallback, `expected fallback for invalid branch: ${JSON.stringify(branch)}`);
	}
	assert.equal(sanitizeBranchInput("foo@{0}"), "");
});
