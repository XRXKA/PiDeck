import { getReadyPlanSteps, type BotGroupPlan } from "./botGroupOrchestrator";

/** 离线实验的输入。契约与每个验收步骤的当前报告由调用方提供，不写入 v1 计划。 */
type PodDeliveryInput = {
	plan: BotGroupPlan;
	contract: {
		planId: string;
		revision: string;
		modules: readonly { moduleId: string; build: string; verify: string }[];
		integration?: string;
		delivery: string;
	};
	snapshot: string;
	/** 当前尝试由调度侧提供。计划 sequence 不能区分同一次运行内的多次重试。 */
	attempts: Readonly<Record<string, number>>;
	reports: readonly {
		planId: string;
		revision: string;
		snapshot: string;
		stepId: string;
		attempt: number;
		sessionId: string;
		verifierId: string;
		verdict: "pass" | "fail" | "blocked" | "inconclusive";
		evidenceRef: string;
	}[];
};

/** 只评估能否进入交付评审，不派发任务、不授予合入权限。 */
export function evaluatePodDelivery({ plan, contract, snapshot, attempts, reports }: PodDeliveryInput) {
	if (plan.archived || !getReadyPlanSteps(plan).some((step) => step.id === contract.delivery)) return "not-ready";
	const { modules, integration, delivery } = contract;
	if (!plan.id.trim() || plan.id !== contract.planId || !contract.revision.trim() || !snapshot.trim() || !modules.length || (modules.length > 1 && !integration)) return "invalid-contract";

	// 一项职责对应一个独立步骤，不能用同一报告覆盖两个模块或兼任集成验收。
	const builds = modules.map((m) => m.build);
	const checks = modules.map((m) => m.verify);
	if (integration !== undefined) checks.push(integration);
	const ids = [...builds, ...checks, delivery];
	const steps = new Map(plan.steps.map((step) => [step.id, step]));
	if (new Set(modules.map((m) => m.moduleId)).size !== modules.length || modules.some((m) => !m.moduleId.trim())) return "invalid-contract";
	if (steps.size !== plan.steps.length || new Set(ids).size !== ids.length || ids.some((id) => !id.trim() || !steps.has(id))) return "invalid-contract";

	const builderIds = new Set<string>();
	const builderSessions = new Set<string>();
	for (const id of builds) {
		const step = steps.get(id);
		if (step?.status !== "passed" || !step.sessionId?.trim() || !step.ownerAgentId.trim()) return "step-incomplete";
		builderIds.add(step.ownerAgentId);
		builderSessions.add(step.sessionId);
	}

	for (const id of checks) {
		const step = steps.get(id);
		if (step?.status !== "passed" || !step.sessionId?.trim() || !step.ownerAgentId.trim()) return "step-incomplete";
		if (builderIds.has(step.ownerAgentId) || builderSessions.has(step.sessionId)) return "not-independent";

		// v1 的人工放行也会得到 passed。仅接受绑定当前验收对象和执行者的单份报告。
		const matches = reports.filter((report) => report.stepId === id);
		if (!matches.length) return "missing-report";
		if (matches.length > 1) return "ambiguous-report";
		const [report] = matches;
		if (!Number.isSafeInteger(attempts[id]) || attempts[id] < 1 || report.attempt !== attempts[id]) return "stale-report";
		if (report.planId !== plan.id || report.revision !== contract.revision || report.snapshot !== snapshot || report.sessionId !== step.sessionId || report.verifierId !== step.ownerAgentId) return "stale-report";
		if (report.verdict !== "pass") return "not-passed";
		if (!report.evidenceRef.trim()) return "missing-evidence";
	}
	return "eligible";
}
