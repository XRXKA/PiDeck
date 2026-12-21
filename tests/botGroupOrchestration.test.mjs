import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

const require = createRequire(import.meta.url);

function loadCodec() {
	return loadTsCommonJs("src/renderer/src/utils/pibotTeamCodec.ts");
}

function loadOrchestrator() {
	return loadTsCommonJs("src/renderer/src/utils/botGroupOrchestrator.ts");
}

test("pibotTeamCodec exports and parses pibot-team v3 with norms and group info", () => {
	const { exportBotGroupAsPiBotTeam, parsePiBotTeamJson } = loadCodec();
	const doc = exportBotGroupAsPiBotTeam(
		{
			id: "g1",
			name: "轻量开发组",
			description: "开发与验收",
			memberAgentIds: ["dev", "qa"],
			coordinatorAgentId: "dev",
			maxAutoRounds: 15,
			createdAt: 1,
			updatedAt: 1,
		},
		[
			{ id: "dev", name: "全栈开发", description: "端到端开发", icon: "💻", systemPrompt: "负责实现", norms: ["先打通主路径", "补齐单测"], autoCheck: true, category: "coding", createdAt: 1, updatedAt: 1, usageCount: 0 },
			{ id: "qa", name: "测试工程师", description: "验收回归", icon: "🧪", systemPrompt: "负责测试", category: "analysis", createdAt: 1, updatedAt: 1, usageCount: 0 },
		],
	);
	assert.equal(doc.format, "pibot-team");
	assert.equal(doc.version, 3);

	const parsed = parsePiBotTeamJson(JSON.stringify(doc), "zh");
	assert.equal(parsed.ok, true);
	assert.equal(parsed.bots.length, 2);
	assert.equal(JSON.stringify(parsed.bots[0].norms), JSON.stringify(["先打通主路径", "补齐单测"]));
	assert.equal(parsed.bots[0].autoCheck, true);
	assert.equal(parsed.groups[0].name, "轻量开发组");
	assert.equal(parsed.groups[0].coordinatorRef, "dev");

	assert.equal(parsePiBotTeamJson("{bad", "zh").ok, false);
	assert.equal(parsePiBotTeamJson(JSON.stringify({ format: "other" }), "zh").ok, false);
});

test("botGroupOrchestrator enforces dependencies, stop watermark, handoff idempotency, and failure resolution", () => {
	const { createGroupPlan, getReadyPlanSteps, startOrResumePlan, pausePlan, stopPlan, transitionPlanStep, resolveFailedStep, reserveGroupHandoff } = loadOrchestrator();

	let plan = createGroupPlan({
		id: "p1",
		groupId: "g1",
		title: "Test Plan",
		maxAutoRounds: 2,
		steps: [
			{ id: "s1", title: "Plan", ownerAgentId: "lead", dependsOn: [] },
			{ id: "s2", title: "Code", ownerAgentId: "dev", dependsOn: ["s1"], parallel: true },
			{ id: "s3", title: "Test", ownerAgentId: "qa", dependsOn: ["s1"], parallel: true },
			{ id: "s4", title: "Review", ownerAgentId: "rev", dependsOn: ["s2", "s3"] },
		],
	});
	assert.equal(getReadyPlanSteps(plan).length, 0);

	plan = startOrResumePlan(plan);
	const seq = plan.sequence;
	assert.equal(JSON.stringify(getReadyPlanSteps(plan).map((s) => s.id)), JSON.stringify(["s1"]));

	// 幂等交接与轮次上限
	const h1 = reserveGroupHandoff(plan, { sequence: seq, speakerId: "lead", targetId: "dev" });
	assert.equal(h1.allowed, true);
	plan = h1.plan;
	assert.equal(reserveGroupHandoff(plan, { sequence: seq, speakerId: "lead", targetId: "dev" }).reason, "duplicate");
	assert.equal(reserveGroupHandoff(plan, { sequence: seq, speakerId: "dev", targetId: "dev" }).reason, "self");

	const h2 = reserveGroupHandoff(plan, { sequence: seq, speakerId: "lead", targetId: "qa" });
	assert.equal(h2.allowed, true);
	plan = h2.plan;
	assert.equal(reserveGroupHandoff(plan, { sequence: seq, speakerId: "qa", targetId: "rev" }).reason, "round_limit");

	// 停止并抬高止损水位线：旧 sequence 回调被拦截
	plan = pausePlan(plan);
	assert.equal(plan.status, "paused");
	plan = stopPlan(plan);
	assert.equal(reserveGroupHandoff(plan, { sequence: seq, speakerId: "lead", targetId: "rev" }).reason, "stopped");

	// 恢复后推进新 sequence，完成并行步骤与失败处置
	plan = startOrResumePlan(plan);
	plan = transitionPlanStep(plan, "s1", "passed");
	assert.equal(JSON.stringify(getReadyPlanSteps(plan).map((s) => s.id)), JSON.stringify(["s2", "s3"]));

	plan = transitionPlanStep(plan, "s2", "failed");
	plan = resolveFailedStep(plan, "s2", "approve");
	assert.equal(plan.steps.find((s) => s.id === "s2").status, "passed");

	plan = resolveFailedStep(plan, "s3", "skip");
	assert.equal(JSON.stringify(getReadyPlanSteps(plan).map((s) => s.id)), JSON.stringify(["s4"]));

	plan = transitionPlanStep(plan, "s4", "passed");
	assert.equal(plan.status, "completed");
});

test("dev.js resolveWorktreeDevInfo isolates linked worktrees and respects explicit PIDECK_DEV_BRANCH", () => {
	const { resolveWorktreeDevInfo } = require("../scripts/dev.js");
	const wtInfo = resolveWorktreeDevInfo({
		cwd: "/repo/.worktrees/feature-a",
		env: {},
		execGit: (args) => {
			if (args[1] === "--abbrev-ref") return "HEAD";
			if (args[1] === "--git-dir") return "/repo/.git/worktrees/feature-a";
			if (args[1] === "--git-common-dir") return "/repo/.git";
			return "";
		},
	});
	assert.equal(wtInfo.isLinkedWorktree, true);
	assert.equal(wtInfo.userDataDirName, "PiDeck-dev-wt-feature-a");
	assert.ok(wtInfo.vitePort >= 5182 && wtInfo.vitePort <= 5281);

	const explicitInfo = resolveWorktreeDevInfo({
		cwd: "/repo",
		env: { PIDECK_DEV_BRANCH: "feat/my-bot" },
		execGit: () => "",
	});
	assert.equal(explicitInfo.userDataDirName, "PiDeck-dev-feat-my-bot");
});

test("formatAgentPersonaPrompt appends norms and autoCheck without altering plain agents", () => {
	const { formatAgentPersonaPrompt } = loadTsCommonJs("src/main/agents/agentPersonaInstruction.ts");
	assert.equal(formatAgentPersonaPrompt(undefined), "");
	assert.equal(formatAgentPersonaPrompt({ systemPrompt: "  You are a helper.  " }), "You are a helper.");
	assert.equal(
		formatAgentPersonaPrompt({
			systemPrompt: "你是全栈开发",
			norms: ["  先打通主路径  ", "", "补齐单测"],
			autoCheck: true,
		}),
		"你是全栈开发\n\n【工作规范】\n- 先打通主路径\n- 补齐单测\n\n【自动检查】\n修改代码后请主动执行与改动相关的检查命令并核对输出。",
	);
	assert.equal(formatAgentPersonaPrompt({ systemPrompt: "基础人设", autoCheck: false }), "基础人设");
});

test("parseCoordinatorPlan, canDelegateTask, and attachStepSession handle coordinator replies and guardrails", () => {
	const { parseCoordinatorPlan, canDelegateTask, attachStepSession, MAX_DELEGATIONS_PER_TURN } = loadOrchestrator();
	const group = { id: "g1", name: "开发组", coordinatorAgentId: "lead", maxAutoRounds: 10 };
	const members = [
		{ id: "lead", name: "全栈开发" },
		{ id: "qa", name: "测试工程师" },
	];

	assert.equal(MAX_DELEGATIONS_PER_TURN, 3);
	assert.equal(canDelegateTask({ depth: 0, usedCount: 0 }).allowed, true);
	assert.equal(canDelegateTask({ depth: 0, usedCount: 3 }).reason, "limit");
	assert.equal(canDelegateTask({ depth: 1, usedCount: 0 }).reason, "recursive");

	const reply = [
		"好的，这是执行计划：",
		"```pideck-plan",
		JSON.stringify({
			title: "登录功能改造",
			steps: [
				{ id: "s1", title: "实现接口", owner: "@全栈开发", dependsOn: ["missing-dep"], worktreeBranch: "feat/login" },
				{ id: "s2", title: "回归验收", owner: "qa", dependsOn: ["s1", "s2"], parallel: false, deliverables: ["测试报告"] },
				{ id: "s3", title: "兜底步骤", owner: "unknown-person" },
			],
		}),
		"```",
	].join("\n");

	const parsed = parseCoordinatorPlan(reply, group, members, 12345);
	assert.equal(parsed.ok, true);
	assert.equal(parsed.plan.title, "登录功能改造");
	assert.equal(parsed.plan.steps[0].ownerAgentId, "lead");
	assert.equal(JSON.stringify(parsed.plan.steps[0].dependsOn), JSON.stringify([]));
	assert.equal(parsed.plan.steps[0].worktreeBranch, "feat/login");
	assert.equal(parsed.plan.steps[1].ownerAgentId, "qa");
	assert.equal(JSON.stringify(parsed.plan.steps[1].dependsOn), JSON.stringify(["s1"]));
	assert.equal(parsed.plan.steps[2].ownerAgentId, "lead");

	const linked = attachStepSession(parsed.plan, "s1", { sessionId: "sess-1", worktreeBranch: "feat/login-v2" }, 12346);
	assert.equal(linked.steps[0].sessionId, "sess-1");
	assert.equal(linked.steps[0].worktreeBranch, "feat/login-v2");

	assert.equal(parseCoordinatorPlan("没有计划块", group, members).error, "no_block");
	assert.equal(parseCoordinatorPlan("```pideck-plan\n{bad\n```", group, members).error, "invalid_json");
	assert.equal(parseCoordinatorPlan('```pideck-plan\n{"steps":[]}\n```', group, members).error, "empty_steps");
});

test("projectMemoryBlock upserts managed AGENTS.md entries idempotently without touching outside content", () => {
	const { PROJECT_MEMORY_START, PROJECT_MEMORY_END, readManagedProjectMemory, upsertManagedProjectMemory } = loadTsCommonJs("src/renderer/src/utils/projectMemoryBlock.ts");
	const original = "# My Project\n\nUser rule stays untouched.\n";
	const once = upsertManagedProjectMemory(original, [
		{ title: "构建门禁", detail: "运行 npm run typecheck" },
		{ title: "测试规范", detail: "单测走 node --test" },
	]);
	assert.ok(once.startsWith("# My Project\n\nUser rule stays untouched."));
	assert.ok(once.includes(PROJECT_MEMORY_START));
	assert.ok(once.includes(PROJECT_MEMORY_END));

	const twice = upsertManagedProjectMemory(once, [{ title: "构建门禁", detail: "运行 npm run typecheck" }]);
	assert.equal(twice, once);

	const updated = upsertManagedProjectMemory(twice, [{ title: "构建门禁", detail: "运行 typecheck 与 targeted tests" }]);
	assert.ok(updated.includes("User rule stays untouched."));
	const entries = readManagedProjectMemory(updated);
	assert.equal(entries.length, 2);
	assert.equal(entries[0].title, "构建门禁");
	assert.equal(entries[0].detail, "运行 typecheck 与 targeted tests");
});

test("evaluateAutoHandoff respects code masking, ready-step fallback, stop watermark, and recursion guard", () => {
	const { createGroupPlan, startOrResumePlan, transitionPlanStep, evaluateAutoHandoff, setPlanAutoHandoff } = loadOrchestrator();
	const { buildStepWorktreeBranch } = loadTsCommonJs("src/renderer/src/utils/botGroups.ts");
	const members = [
		{ id: "dev", name: "全栈开发" },
		{ id: "qa", name: "测试工程师" },
	];

	let plan = createGroupPlan({
		id: "p-auto",
		groupId: "g-auto",
		title: "Auto Plan",
		maxAutoRounds: 5,
		steps: [
			{ id: "s1", title: "开发", ownerAgentId: "dev", dependsOn: [] },
			{ id: "s2", title: "测试", ownerAgentId: "qa", dependsOn: ["s1"] },
		],
	});
	plan = setPlanAutoHandoff(startOrResumePlan(plan), true);
	plan = transitionPlanStep(plan, "s1", "passed");

	// 递归深度 > 0 必须拦截
	assert.equal(evaluateAutoHandoff(plan, { sequence: plan.sequence, speakerAgentId: "dev", replyText: "请 @测试工程师 验收", members, depth: 1 }).reason, "recursive");

	// 代码块中的 @ 不算点名，但仍会回退到依赖已满足的 ready 步骤 s2
	const h = evaluateAutoHandoff(plan, {
		sequence: plan.sequence,
		speakerAgentId: "dev",
		replyText: "```txt\n@测试工程师\n```\n已完成开发",
		members,
	});
	assert.equal(h.action, "handoff");
	assert.equal(h.targetAgentId, "qa");
	assert.equal(h.targetStepId, "s2");

	// 相同 turn 重复交接被幂等去重拦截
	assert.equal(evaluateAutoHandoff(h.nextPlan, { sequence: plan.sequence, speakerAgentId: "dev", replyText: "再次 @测试工程师", members }).reason, "duplicate");

	// Worktree 分支名清洗
	assert.equal(buildStepWorktreeBranch("Group 1!", "step/2"), "bot/group-1/step-2");
});

test("computeWatchedSessionsSignature stays stable during streaming and flips only on running state change", () => {
	const { computeWatchedSessionsSignature } = loadOrchestrator();
	assert.equal(
		computeWatchedSessionsSignature([], () => true),
		"",
	);
	const sigRunningA = computeWatchedSessionsSignature(["s1", "s2"], (id) => id === "s1");
	const sigRunningB = computeWatchedSessionsSignature(["s1", "s2"], (id) => id === "s1");
	assert.equal(sigRunningA, sigRunningB);
	assert.equal(sigRunningA, "s1:1|s2:0");
	assert.equal(
		computeWatchedSessionsSignature(["s1", "s2"], () => false),
		"s1:0|s2:0",
	);
});
