import assert from "node:assert/strict";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

const { canHandoffBetween } = loadTsCommonJs("src/renderer/src/utils/botGroups.ts");
const { createGroupPlan, startOrResumePlan, transitionPlanStep, evaluateAutoHandoff, setPlanArchived, shouldRestorePlanSummary, formatUnfinishedPlanSummary } = loadTsCommonJs("src/renderer/src/utils/botGroupOrchestrator.ts");
const { DEFAULT_IDLE_COMPACTION, normalizeIdleCompactionConfig, evaluateIdleCompaction } = loadTsCommonJs("src/renderer/src/utils/idleCompactionPolicy.ts");
const { classifyCommandRisk } = loadTsCommonJs("src/renderer/src/utils/commandRiskGuard.ts");

test("canHandoffBetween and evaluateAutoHandoff enforce watching fallback and handoff allowlist", () => {
	const hubGroup = { coordinatorAgentId: "lead", handoffMode: "coordinator-hub", watchingMemberIds: ["lead"] };
	assert.equal(canHandoffBetween(hubGroup, "lead", "dev"), true);
	assert.equal(canHandoffBetween(hubGroup, "dev", "lead"), true);
	assert.equal(canHandoffBetween(hubGroup, "dev", "qa"), false);

	const allowGroup = { coordinatorAgentId: "lead", handoffMode: "allowlist", handoffAllow: { dev: ["qa"] } };
	assert.equal(canHandoffBetween(allowGroup, "dev", "qa"), true);
	assert.equal(canHandoffBetween(allowGroup, "qa", "dev"), false);

	let plan = createGroupPlan({
		id: "p1",
		groupId: "g1",
		title: "Hub Plan",
		maxAutoRounds: 5,
		steps: [
			{ id: "s1", title: "编码", ownerAgentId: "dev", dependsOn: [] },
			{ id: "s2", title: "汇总", ownerAgentId: "lead", dependsOn: ["s3"] },
			{ id: "s3", title: "外部确认", ownerAgentId: "qa", dependsOn: ["s2"] },
		],
	});
	plan = startOrResumePlan(plan);
	plan = transitionPlanStep(plan, "s1", "passed");

	const members = [
		{ id: "lead", name: "统筹" },
		{ id: "dev", name: "开发" },
		{ id: "qa", name: "测试" },
	];

	// dev -> qa 被 coordinator-hub 拦截
	assert.equal(evaluateAutoHandoff(plan, { sequence: plan.sequence, speakerAgentId: "dev", replyText: "请 @测试 验收", members, group: hubGroup }).reason, "disallowed_route");

	// 无 @ 且无 ready 步骤时，回退唤醒 watchingMemberIds 中的统筹
	const watched = evaluateAutoHandoff(plan, { sequence: plan.sequence, speakerAgentId: "dev", replyText: "已完成编码", members, group: hubGroup });
	assert.equal(watched.action, "handoff");
	assert.equal(watched.targetAgentId, "lead");
});

test("plan archive, restore判定, and resume summary match Reman plan lifecycle", () => {
	let plan = createGroupPlan({
		id: "p2",
		groupId: "g1",
		title: "发布计划",
		maxAutoRounds: 5,
		steps: [
			{ id: "s1", title: "实现", ownerAgentId: "dev", dependsOn: [] },
			{ id: "s2", title: "验收", ownerAgentId: "qa", dependsOn: ["s1"] },
		],
	});
	assert.equal(shouldRestorePlanSummary({ plan, lastSummaryVisible: true }), false);
	assert.equal(shouldRestorePlanSummary({ plan, lastSummaryVisible: false }), true);

	const summary = formatUnfinishedPlanSummary(
		plan,
		new Map([
			["dev", { name: "开发" }],
			["qa", { name: "测试" }],
		]),
	);
	assert.match(summary, /\[活跃计划续接：发布计划\]/);
	assert.match(summary, /@开发/);

	plan = transitionPlanStep(plan, "s1", "passed");
	plan = transitionPlanStep(plan, "s2", "passed");
	assert.equal(shouldRestorePlanSummary({ plan, lastSummaryVisible: false }), false);
	assert.equal(setPlanArchived(plan, true).archived, true);
});

test("idleCompactionPolicy enforces one-shot trigger, approval safety, and clamped ranges", () => {
	const cfg = normalizeIdleCompactionConfig({ enabled: true, tokens: 10_000, idleMinutes: 1 });
	assert.equal(cfg.tokens, 80_000);
	assert.equal(cfg.idleMinutes, 3);
	assert.equal(DEFAULT_IDLE_COMPACTION.enabled, false);

	const base = { isRunning: false, isWaitingApproval: false, inputTokens: 100_000, lastRunEndedAt: 0, now: 5 * 60_000, alreadyTriggeredForLastRun: false };
	assert.equal(evaluateIdleCompaction({ ...cfg, enabled: false }, base).reason, "disabled");
	assert.equal(evaluateIdleCompaction(cfg, { ...base, isRunning: true }).reason, "running");
	assert.equal(evaluateIdleCompaction(cfg, { ...base, isWaitingApproval: true }).reason, "waiting_approval");
	assert.equal(evaluateIdleCompaction(cfg, { ...base, alreadyTriggeredForLastRun: true }).reason, "already_triggered");
	assert.equal(evaluateIdleCompaction(cfg, { ...base, inputTokens: 50_000 }).reason, "below_threshold");
	assert.equal(evaluateIdleCompaction(cfg, { ...base, now: 60_000 }).reason, "not_idle_enough");
	assert.equal(evaluateIdleCompaction(cfg, base).shouldCompact, true);
});

test("commandRiskGuard separates disaster, protected, and normal commands", () => {
	assert.equal(classifyCommandRisk("rm -rf /").level, "disaster");
	assert.equal(classifyCommandRisk("mkfs.ext4 /dev/sda1").level, "disaster");
	assert.equal(classifyCommandRisk("git config core.hooksPath .githooks").level, "protected");
	assert.equal(classifyCommandRisk("cat D:/GithubProject/sonic/GITLAB-API-TOKEN.txt").level, "protected");
	assert.equal(classifyCommandRisk("node --test tests/botGroups.test.mjs").level, "normal");
});
