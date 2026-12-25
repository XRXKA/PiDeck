import assert from "node:assert/strict";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

const { createGroupPlan, startOrResumePlan, pausePlan, stopPlan, attachStepSession, transitionPlanStep, resolveFailedStep, getReadyPlanSteps, evaluateAutoHandoff } = loadTsCommonJs("src/renderer/src/utils/botGroupOrchestrator.ts");
const { evaluatePodDelivery } = loadTsCommonJs("src/renderer/src/utils/modulePodDelivery.ts");

// 以 Git 选区发起会话评审为例。执行真实 v1 状态转换，外部验收报告用可替换的样本。
function scenario(crossModule = false) {
	const modules = (crossModule ? ["git", "session"] : ["git"]).map((moduleId) => ({ moduleId, build: "build-" + moduleId, verify: "verify-" + moduleId }));
	const checks = modules.map((m) => m.verify);
	const steps = modules.flatMap(({ build, verify }) => [
		{ id: build, title: build, ownerAgentId: build },
		{ id: verify, title: verify, ownerAgentId: verify, dependsOn: [build] },
	]);
	if (crossModule) {
		steps.push({ id: "integration", title: "选区传入评审会话", ownerAgentId: "qa", dependsOn: [...checks] });
		checks.push("integration");
	}
	steps.push({ id: "deliver", title: "交付", ownerAgentId: "lead", dependsOn: checks });
	let plan = startOrResumePlan(createGroupPlan({ id: "p", groupId: "g", title: "Diff 评审", steps, maxAutoRounds: 10 }));
	const contract = { planId: plan.id, revision: "v1", modules, integration: crossModule ? "integration" : undefined, delivery: "deliver" };
	const reports = [];
	for (const step of steps.slice(0, -1)) {
		assert.ok(getReadyPlanSteps(plan).some((s) => s.id === step.id));
		const sessionId = "session-" + step.id;
		plan = attachStepSession(plan, step.id, { sessionId });
		plan = transitionPlanStep(plan, step.id, "running");
		plan = transitionPlanStep(plan, step.id, "passed");
		if (checks.includes(step.id)) reports.push({ planId: plan.id, revision: contract.revision, snapshot: "tree-A", stepId: step.id, attempt: 1, sessionId, verifierId: step.ownerAgentId, verdict: "pass", evidenceRef: "log/" + step.id });
	}
	return { plan, contract, snapshot: "tree-A", attempts: Object.fromEntries(checks.map((id) => [id, 1])), reports };
}

test("复用同一会话重试后，迟到的旧报告失效，其他模块的报告不受影响", () => {
	const input = scenario(true);
	input.attempts["verify-git"]++;
	assert.equal(evaluatePodDelivery(input), "stale-report");
	input.reports[0].attempt++;
	assert.equal(evaluatePodDelivery(input), "eligible");
});

test("v1 可选中交接目标，报告为受阻时仍不能进入交付评审", () => {
	const input = scenario();
	const result = evaluateAutoHandoff(input.plan, { sequence: input.plan.sequence, speakerAgentId: "verify-git", replyText: "验收环境不可用", members: [{ id: "lead", name: "负责人" }] });
	assert.equal(result.action, "handoff");
	assert.equal(result.targetStepId, "deliver");
	input.reports[0].verdict = "blocked";
	assert.equal(evaluatePodDelivery({ ...input, plan: result.nextPlan }), "not-passed");
});

test("缺少模块、步骤或计划绑定时不能按空集合放行", () => {
	const input = scenario();
	for (const patch of [{ modules: [] }, { modules: [{ moduleId: "git", build: "missing", verify: "verify-git" }] }, { planId: "other" }]) {
		assert.equal(evaluatePodDelivery({ ...input, contract: { ...input.contract, ...patch } }), "invalid-contract");
	}
});

test("单模块证据完整可进入交付评审，重算不改变计划", () => {
	const input = scenario();
	const original = JSON.stringify(input);
	assert.equal(evaluatePodDelivery(input), "eligible");
	assert.equal(evaluatePodDelivery(input), "eligible");
	assert.equal(JSON.stringify(input), original);
});

for (const resolution of ["skip", "approve"]) {
	test(`v1 ${resolution} 可满足步骤依赖，但缺少独立报告仍须拦截`, () => {
		const input = scenario();
		input.plan = resolveFailedStep(transitionPlanStep(input.plan, "verify-git", "failed"), "verify-git", resolution);
		input.reports = [];
		assert.ok(getReadyPlanSteps(input.plan).some((s) => s.id === "deliver"));
		assert.equal(evaluatePodDelivery(input), resolution === "skip" ? "step-incomplete" : "missing-report");
	});
}

test("多模块各自通过仍需要集成验收，补齐后允许评审", () => {
	const input = scenario(true);
	const integration = input.reports.pop();
	assert.equal(evaluatePodDelivery(input), "missing-report");
	input.reports.push(integration);
	assert.equal(evaluatePodDelivery(input), "eligible");
	input.contract.integration = undefined;
	assert.equal(evaluatePodDelivery(input), "invalid-contract");
});

test("跨模块不能复用同一验收步骤或把模块报告作为集成报告", () => {
	const input = scenario(true);
	input.contract.integration = "verify-git";
	assert.equal(evaluatePodDelivery(input), "invalid-contract");
	input.contract.integration = "integration";
	input.contract.modules[1].verify = "verify-git";
	assert.equal(evaluatePodDelivery(input), "invalid-contract");
});

test("验收版本由当前契约及代码快照决定，重验后恢复", () => {
	const input = scenario();
	input.snapshot = "tree-B";
	assert.equal(evaluatePodDelivery(input), "stale-report");
	input.reports[0].snapshot = input.snapshot;
	input.contract.revision = "v2";
	assert.equal(evaluatePodDelivery(input), "stale-report");
	input.reports[0].revision = "v2";
	assert.equal(evaluatePodDelivery(input), "eligible");
});

for (const field of ["ownerAgentId", "sessionId"]) {
	test(`其他模块 Builder 与集成验收共用 ${field} 时拒绝自证`, () => {
		const input = scenario(true);
		const builder = input.plan.steps.find((s) => s.id === "build-session");
		const verifier = input.plan.steps.find((s) => s.id === "integration");
		builder[field] = verifier[field];
		assert.equal(evaluatePodDelivery(input), "not-independent");
	});
}

test("停止、暂停和已交付计划不再派发", () => {
	const input = scenario();
	for (const plan of [stopPlan(input.plan), pausePlan(input.plan), transitionPlanStep(input.plan, "deliver", "passed")]) {
		assert.equal(evaluatePodDelivery({ ...input, plan }), "not-ready");
	}
});

for (const [field, value, expected] of [
	["planId", "other", "stale-report"],
	["sessionId", "old-session", "stale-report"],
	["verifierId", "another-agent", "stale-report"],
	["evidenceRef", " ", "missing-evidence"],
	["verdict", "blocked", "not-passed"],
	["verdict", "fail", "not-passed"],
	["verdict", "inconclusive", "not-passed"],
]) {
	test(`报告 ${field}=${value} 不放行`, () => {
		const input = scenario();
		input.reports[0][field] = value;
		assert.equal(evaluatePodDelivery(input), expected);
	});
}

test("同一步骤有冲突报告时不能挑选一份通过的结果", () => {
	const input = scenario();
	input.reports.push({ ...input.reports[0], verdict: "fail" });
	assert.equal(evaluatePodDelivery(input), "ambiguous-report");
});
