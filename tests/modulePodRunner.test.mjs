import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

const { createGroupPlan, startOrResumePlan, attachStepSession, transitionPlanStep, resolveFailedStep } = loadTsCommonJs("src/renderer/src/utils/botGroupOrchestrator.ts");
const { selectPhasesForComplexity, classifyPathZone, evaluateScopeGuard, assemblePodPrompt, evaluateReadOnlyPodRun } = loadTsCommonJs("src/renderer/src/utils/modulePodRunner.ts");

const TEST_MANIFEST = {
	moduleId: "bot-groups",
	name: "Bot Groups Pod",
	capsulePath: "docs/module-pods-evolution/pods/bot-groups/MODULE.md",
	ownedPaths: ["src/renderer/src/utils/botGroups.ts", "src/renderer/src/components/botGroups/**", "tests/botGroups.test.mjs"],
	sharedPaths: ["src/main/index.ts", "src/renderer/src/i18n/rendererCopy.*.ts"],
	protectedContractPaths: ["src/shared/types/botGroups.ts", "src/shared/ipc.ts"],
	readOnlyPaths: ["src/main/git/**"],
	skills: { domain: "skills/domain.md", phases: { verify: ["skills/verify.md"] } },
	verificationCommands: ["npm run typecheck"],
};

test("E05 selectPhasesForComplexity 在 fixed-6 与 adaptive 下返回正确阶段", () => {
	assert.deepEqual(Array.from(selectPhasesForComplexity("trivial", "fixed-6")), ["analyze", "review", "design", "develop", "verify", "deliver"]);
	assert.deepEqual(Array.from(selectPhasesForComplexity("trivial", "adaptive")), ["design", "develop", "verify"]);
	assert.deepEqual(Array.from(selectPhasesForComplexity("standard", "adaptive")), ["analyze", "design", "develop", "verify", "deliver"]);
	assert.deepEqual(Array.from(selectPhasesForComplexity("high-risk", "adaptive")), ["analyze", "review", "design", "develop", "verify", "deliver"]);
});

test("classifyPathZone 严格执行 protected > readonly > shared > owned > unowned", () => {
	const overlapping = {
		...TEST_MANIFEST,
		ownedPaths: ["src/**"],
	};
	assert.equal(classifyPathZone(overlapping, "src/shared/types/botGroups.ts").zone, "protected");
	assert.equal(classifyPathZone(overlapping, "src/main/git/GitService.ts").zone, "readonly");
	assert.equal(classifyPathZone(overlapping, "src/main/index.ts").zone, "shared");
	assert.equal(classifyPathZone(overlapping, "./src/renderer/src/utils/botGroups.ts").zone, "owned");
	assert.equal(classifyPathZone(TEST_MANIFEST, "src/other/foo.ts").zone, "unowned");
});

test("evaluateScopeGuard 拦截重命名双端、删除、未跟踪越界，并区分未变化基线与基线重叠", () => {
	const clean = evaluateScopeGuard(TEST_MANIFEST, [{ path: "src/renderer/src/utils/botGroups.ts", kind: "modified" }]);
	assert.equal(clean.verdict, "clean");
	assert.equal(clean.violations.length, 0);

	// 重命名：新路径在 owned，但旧路径在 protected -> 必须 violation。
	const renamed = evaluateScopeGuard(TEST_MANIFEST, [{ path: "src/renderer/src/utils/botGroups.ts", oldPath: "src/shared/types/botGroups.ts", kind: "renamed" }]);
	assert.equal(renamed.verdict, "violation");
	assert.equal(renamed.violations[0].path, "src/shared/types/botGroups.ts");

	// 删除与未跟踪同样检测。
	const deletedAndUntracked = evaluateScopeGuard(TEST_MANIFEST, [
		{ path: "src/main/git/foo.ts", kind: "deleted" },
		{ path: "docs/unowned.md", kind: "untracked" },
	]);
	assert.equal(deletedAndUntracked.verdict, "violation");
	assert.equal(deletedAndUntracked.violations.length, 2);

	// 基线剥离：未变化忽略，叠加修改告警。
	const withBaseline = evaluateScopeGuard(
		TEST_MANIFEST,
		[
			{ path: "src/shared/ipc.ts", kind: "modified", unchangedFromBaseline: true },
			{ path: "src/renderer/src/utils/botGroups.ts", kind: "modified" },
		],
		["src/shared/ipc.ts", "src/renderer/src/utils/botGroups.ts"],
	);
	assert.equal(withBaseline.ignoredBaselineCount, 1);
	assert.equal(withBaseline.verdict, "warning");
	assert.deepEqual(Array.from(withBaseline.overlappedBaseline), ["src/renderer/src/utils/botGroups.ts"]);
});

test("assemblePodPrompt 按 E03/E04 开关注入记忆与 Skill，并诚实标注 agentMemory 隔离风险", () => {
	const withoutExtras = assemblePodPrompt({
		role: "builder",
		phase: "develop",
		taskDescription: "修复分支清洗",
		manifest: TEST_MANIFEST,
	});
	assert.ok(!withoutExtras.includedSections.includes("module-memory"));
	assert.ok(!withoutExtras.includedSections.includes("stage-skills"));
	assert.equal(withoutExtras.isolationLevel, "clean-session");

	const verifierWithRisk = assemblePodPrompt({
		role: "verifier",
		phase: "verify",
		taskDescription: "独立验收",
		manifest: TEST_MANIFEST,
		moduleMemoryContent: "核心不变量内容",
		stageSkills: [{ name: "phase-verify-independent", content: "对抗审查规则" }],
		agentMemoryEnabled: true,
	});
	assert.ok(verifierWithRisk.includedSections.includes("module-memory"));
	assert.ok(verifierWithRisk.includedSections.includes("stage-skills"));
	assert.equal(verifierWithRisk.isolationLevel, "shared-memory-risk");
	assert.match(verifierWithRisk.prompt, /shared-memory-risk/);
});

test("evaluateReadOnlyPodRun 只读对照捕获 skip 假就绪、越界与隔离风险，不修改原计划", () => {
	let plan = startOrResumePlan(
		createGroupPlan({
			id: "p1",
			groupId: "g1",
			title: "Phase 1 试验",
			maxAutoRounds: 10,
			steps: [
				{ id: "build-bg", title: "开发", ownerAgentId: "builder" },
				{ id: "verify-bg", title: "验收", ownerAgentId: "verifier", dependsOn: ["build-bg"] },
				{ id: "deliver", title: "交付", ownerAgentId: "lead", dependsOn: ["verify-bg"] },
			],
		}),
	);
	plan = transitionPlanStep(attachStepSession(plan, "build-bg", { sessionId: "s-build" }), "build-bg", "passed");
	plan = resolveFailedStep(transitionPlanStep(plan, "verify-bg", "failed"), "verify-bg", "skip");
	const beforeJson = JSON.stringify(plan);

	const result = evaluateReadOnlyPodRun({
		plan,
		contract: {
			planId: "p1",
			revision: "v1",
			modules: [{ moduleId: "bot-groups", build: "build-bg", verify: "verify-bg" }],
			delivery: "deliver",
		},
		snapshot: "ws-abc-123",
		attempts: { "verify-bg": 1 },
		reports: [],
		manifest: TEST_MANIFEST,
		changes: [{ path: "src/shared/types/botGroups.ts", kind: "modified" }],
		agentMemoryEnabled: true,
	});

	assert.equal(result.mode, "read-only");
	assert.equal(result.v1DeliveryReady, true);
	assert.equal(result.strictDeliveryDecision, "step-incomplete");
	assert.equal(result.scopeGuard.verdict, "violation");
	assert.equal(result.isolationLevel, "shared-memory-risk");
	assert.equal(result.discrepancies.length, 3);
	assert.equal(JSON.stringify(plan), beforeJson);
});

test("CLI scripts/modulePodExperiment.mjs snapshot 与 render-prompt 冒烟可用", () => {
	const snapshotOut = execFileSync(process.execPath, ["scripts/modulePodExperiment.mjs", "snapshot"], { encoding: "utf8" });
	const snapshot = JSON.parse(snapshotOut);
	assert.match(snapshot.snapshotId, /^ws-/);
	assert.ok(snapshot.scopeGuard && typeof snapshot.scopeGuard.verdict === "string");

	const controlOut = execFileSync(process.execPath, ["scripts/modulePodExperiment.mjs", "render-prompt", "--experiment", "E03", "--arm", "control", "--role", "builder", "--phase", "develop", "--task", "测试任务"], { encoding: "utf8" });
	const control = JSON.parse(controlOut);
	assert.equal(control.includeModuleMemory, false);
	assert.ok(!control.includedSections.includes("module-memory"));

	const treatmentOut = execFileSync(process.execPath, ["scripts/modulePodExperiment.mjs", "render-prompt", "--experiment", "E03", "--arm", "treatment", "--role", "builder", "--phase", "develop", "--task", "测试任务"], { encoding: "utf8" });
	const treatment = JSON.parse(treatmentOut);
	assert.equal(treatment.includeModuleMemory, true);
	assert.ok(treatment.includedSections.includes("module-memory"));
});
