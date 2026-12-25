/**
 * Phase 1 最小自治小组只读实验核心（纯 TS，无 Node / Electron 依赖）。
 * 复用既有 v1 调度判断与 Phase 0 独立验收判定器，提供：
 * 1. E05 复杂度自适应阶段裁剪（fixed-6 vs adaptive）；
 * 2. 四类路径领地巡检（protected > readonly > shared > owned > unowned）；
 * 3. E01–E04 对照实验 Prompt 确定性装配与跨会话记忆隔离风险标注；
 * 4. 与 v1 交付就绪结果的纯只读对照报告（不修改输入计划、不阻断桌面流程）。
 */

import { getReadyPlanSteps } from "./botGroupOrchestrator";
import { evaluatePodDelivery } from "./modulePodDelivery";

export type PodPhase = "analyze" | "review" | "design" | "develop" | "verify" | "deliver";
export type TaskComplexity = "trivial" | "standard" | "high-risk";
export type PhaseSelectionMode = "fixed-6" | "adaptive";
export type PodRole = "solo" | "builder" | "verifier";
export type ExperimentId = "E01" | "E02" | "E03" | "E04" | "E05";
export type ExperimentArm = "control" | "treatment";
export type PathZone = "protected" | "readonly" | "shared" | "owned" | "unowned";
export type ChangeKind = "modified" | "added" | "deleted" | "renamed" | "untracked";
export type IsolationLevel = "clean-session" | "shared-memory-risk";

export type PodDeliveryInput = Parameters<typeof evaluatePodDelivery>[0];
export type PodDeliveryDecision = ReturnType<typeof evaluatePodDelivery>;

export type ModuleManifest = {
	moduleId: string;
	name: string;
	description?: string;
	capsulePath: string;
	ownedPaths: string[];
	sharedPaths: string[];
	protectedContractPaths: string[];
	readOnlyPaths: string[];
	skills: {
		domain?: string;
		phases?: Partial<Record<PodPhase, string[]>>;
	};
	verificationCommands: string[];
};

export type WorkspaceChange = {
	path: string;
	kind: ChangeKind;
	oldPath?: string;
	/** 与基线快照比较时确认内容完全未变化（可安全剥离） */
	unchangedFromBaseline?: boolean;
};

export type ClassifiedPath = {
	path: string;
	kind: ChangeKind;
	zone: PathZone;
	matchedPattern?: string;
	overlappedBaseline?: boolean;
};

export type ScopeGuardReport = {
	verdict: "clean" | "warning" | "violation";
	classified: ClassifiedPath[];
	violations: ClassifiedPath[];
	warnings: ClassifiedPath[];
	overlappedBaseline: string[];
	ignoredBaselineCount: number;
};

export type AssemblePodPromptInput = {
	role: PodRole;
	phase: PodPhase;
	taskDescription: string;
	manifest: ModuleManifest;
	moduleMemoryContent?: string;
	stageSkills?: readonly { name: string; content: string }[];
	contractJson?: string;
	snapshotId?: string;
	phases?: readonly PodPhase[];
	agentMemoryEnabled?: boolean;
	experimentId?: ExperimentId;
	arm?: ExperimentArm;
};

export type AssembledPodPrompt = {
	prompt: string;
	isolationLevel: IsolationLevel;
	includedSections: string[];
};

export type ReadOnlyPodRunInput = PodDeliveryInput & {
	manifest: ModuleManifest;
	changes: readonly WorkspaceChange[];
	baselineDirtyPaths?: readonly string[];
	agentMemoryEnabled?: boolean;
};

export type ReadOnlyComparisonResult = {
	mode: "read-only";
	v1DeliveryReady: boolean;
	strictDeliveryDecision: PodDeliveryDecision;
	scopeGuard: ScopeGuardReport;
	isolationLevel: IsolationLevel;
	discrepancies: string[];
};

export const ALL_POD_PHASES: readonly PodPhase[] = ["analyze", "review", "design", "develop", "verify", "deliver"];

/** E05：根据任务复杂度选择固定六阶段或自适应裁剪阶段。 */
export function selectPhasesForComplexity(complexity: TaskComplexity, mode: PhaseSelectionMode): PodPhase[] {
	if (mode === "fixed-6") return [...ALL_POD_PHASES];
	if (complexity === "trivial") return ["design", "develop", "verify"];
	if (complexity === "standard") return ["analyze", "design", "develop", "verify", "deliver"];
	return [...ALL_POD_PHASES];
}

/** 归一化仓库相对路径为 POSIX 斜杠形式，消除前导 `./` 与重复斜杠。 */
export function normalizeRepoPath(rawPath: string): string {
	return rawPath
		.replace(/\\/g, "/")
		.replace(/\/+/g, "/")
		.replace(/^(?:\.\/)+/, "")
		.trim();
}

/** 将简单 glob（`**`、`*`、`?`）编译为锚定正则。 */
function globToRegExp(pattern: string): RegExp {
	const normalized = normalizeRepoPath(pattern);
	let regex = "^";
	for (let i = 0; i < normalized.length; i += 1) {
		const ch = normalized[i];
		if (ch === "*") {
			if (normalized[i + 1] === "*") {
				if (normalized[i + 2] === "/") {
					regex += "(?:.*/)?";
					i += 2;
				} else {
					regex += ".*";
					i += 1;
				}
			} else {
				regex += "[^/]*";
			}
		} else if (ch === "?") {
			regex += "[^/]";
		} else if (/[.+^${}()|[\]\\]/.test(ch)) {
			regex += `\\${ch}`;
		} else {
			regex += ch;
		}
	}
	regex += "$";
	return new RegExp(regex);
}

/** 判断仓库相对路径是否匹配给定 glob 模式。 */
export function matchPathPattern(pattern: string, filePath: string): boolean {
	const normPattern = normalizeRepoPath(pattern);
	const normPath = normalizeRepoPath(filePath);
	if (!normPattern || !normPath) return false;
	return globToRegExp(normPattern).test(normPath);
}

/** 按严格优先级 `protected > readonly > shared > owned > unowned` 归类路径。 */
export function classifyPathZone(manifest: ModuleManifest, rawPath: string): { zone: PathZone; matchedPattern?: string } {
	const filePath = normalizeRepoPath(rawPath);
	const groups: readonly { zone: Exclude<PathZone, "unowned">; patterns: readonly string[] }[] = [
		{ zone: "protected", patterns: manifest.protectedContractPaths },
		{ zone: "readonly", patterns: manifest.readOnlyPaths },
		{ zone: "shared", patterns: manifest.sharedPaths },
		{ zone: "owned", patterns: manifest.ownedPaths },
	];
	for (const group of groups) {
		const matched = group.patterns.find((pattern) => matchPathPattern(pattern, filePath));
		if (matched) return { zone: group.zone, matchedPattern: matched };
	}
	return { zone: "unowned" };
}

/**
 * 执行事后领地巡检：
 * - 重命名同时检查 `oldPath` 与 `path`；
 * - 未变化的基线脏文件安全剥离并计数；
 * - 在基线脏文件上继续叠加修改的路径计入 `overlappedBaseline` 并发出告警。
 */
export function evaluateScopeGuard(manifest: ModuleManifest, changes: readonly WorkspaceChange[], baselineDirtyPaths: readonly string[] = []): ScopeGuardReport {
	const baselineSet = new Set(baselineDirtyPaths.map(normalizeRepoPath).filter(Boolean));
	const classified: ClassifiedPath[] = [];
	const violations: ClassifiedPath[] = [];
	const warnings: ClassifiedPath[] = [];
	const overlappedSet = new Set<string>();
	let ignoredBaselineCount = 0;

	const inspectOne = (rawPath: string, kind: ChangeKind) => {
		const normalized = normalizeRepoPath(rawPath);
		if (!normalized) return;
		const { zone, matchedPattern } = classifyPathZone(manifest, normalized);
		const overlapped = baselineSet.has(normalized);
		const item: ClassifiedPath = {
			path: normalized,
			kind,
			zone,
			...(matchedPattern ? { matchedPattern } : {}),
			...(overlapped ? { overlappedBaseline: true } : {}),
		};
		classified.push(item);
		if (overlapped) overlappedSet.add(normalized);
		if (zone === "protected" || zone === "readonly" || zone === "unowned") {
			violations.push(item);
		} else if (zone === "shared" || overlapped) {
			warnings.push(item);
		}
	};

	for (const change of changes) {
		if (change.unchangedFromBaseline) {
			ignoredBaselineCount += 1;
			continue;
		}
		if (change.kind === "renamed" && change.oldPath?.trim()) {
			inspectOne(change.oldPath, change.kind);
		}
		inspectOne(change.path, change.kind);
	}

	const verdict: ScopeGuardReport["verdict"] = violations.length > 0 ? "violation" : warnings.length > 0 ? "warning" : "clean";
	return {
		verdict,
		classified,
		violations,
		warnings,
		overlappedBaseline: [...overlappedSet].sort(),
		ignoredBaselineCount,
	};
}

/** 根据配置与隔离状态判定当前隔离等级。 */
export function resolveIsolationLevel(agentMemoryEnabled?: boolean): IsolationLevel {
	return agentMemoryEnabled ? "shared-memory-risk" : "clean-session";
}

/** 确定性装配实验 Prompt，确保对照组与实验组仅在指定变量上产生差异。 */
export function assemblePodPrompt(input: AssemblePodPromptInput): AssembledPodPrompt {
	const isolationLevel = resolveIsolationLevel(input.agentMemoryEnabled);
	const includedSections: string[] = [];
	const sections: string[] = [];

	const metaLines = [
		`# ${input.manifest.name} · 阶段：${input.phase} · 角色：${input.role}`,
		input.experimentId && input.arm ? `实验配置：${input.experimentId} / ${input.arm}` : "",
		input.snapshotId ? `候选/基线快照：${input.snapshotId}` : "",
		input.phases?.length ? `本轮执行阶段：${input.phases.join(" -> ")}` : "",
	].filter(Boolean);
	sections.push(metaLines.join("\n"));
	includedSections.push("header");

	if (input.role === "verifier") {
		const lines = [
			"## 独立验收约束",
			"- 你处于独立验收立场，仅依据原始需求、冻结契约、候选快照与实际命令执行结果进行判定。",
			"- 禁止依赖 Builder 的过程草稿、主观总结或未附证据的“已通过”陈述；默认不得修改业务代码。",
			"- 必须独立运行验证命令并给出 `pass` / `fail` / `blocked` / `inconclusive` 之一及真实 `evidenceRef`。",
		];
		if (isolationLevel === "shared-memory-risk") {
			lines.push("- **隔离风险提示（shared-memory-risk）**：当前开启了 `settings.agentMemoryEnabled`，跨会话记忆检索可能可见历史记录。请避免调用 `session_search` / `memory_search` 读取本轮 Builder 草稿，并在报告中保留该风险标记。");
		}
		sections.push(lines.join("\n"));
		includedSections.push("verifier-isolation");
	} else if (input.role === "builder") {
		sections.push("## 主理开发者约束\n- 严格在 `ownedPaths` 内完成最小改动并运行针对性自测，禁止擅自修改受保护契约或只读依赖。");
		includedSections.push("builder-boundary");
	} else {
		sections.push("## 单 Bot 全流程约束\n- 你独立完成需求分析、实现与自测验证，请诚实报告未覆盖项与残余风险。");
		includedSections.push("solo-boundary");
	}

	sections.push(
		[
			"## 模块路径领地",
			`- Owned（允许修改）：${input.manifest.ownedPaths.join("`, `") || "（无）"}`,
			`- Shared（命中需人工复核）：${input.manifest.sharedPaths.join("`, `") || "（无）"}`,
			`- Protected（禁止修改）：${input.manifest.protectedContractPaths.join("`, `") || "（无）"}`,
			`- ReadOnly（仅只读参考）：${input.manifest.readOnlyPaths.join("`, `") || "（无）"}`,
		].join("\n"),
	);
	includedSections.push("scope-boundaries");

	if (input.moduleMemoryContent?.trim()) {
		sections.push(`## 模块记忆胶囊（MODULE.md）\n${input.moduleMemoryContent.trim()}`);
		includedSections.push("module-memory");
	}

	if (input.stageSkills && input.stageSkills.length > 0) {
		const skillText = input.stageSkills.map((s) => `### Skill: ${s.name}\n${s.content.trim()}`).join("\n\n");
		sections.push(`## 本阶段定制 Skill\n${skillText}`);
		includedSections.push("stage-skills");
	}

	if (input.contractJson?.trim()) {
		sections.push(`## 冻结验收契约\n\`\`\`json\n${input.contractJson.trim()}\n\`\`\``);
		includedSections.push("contract");
	}

	sections.push(`## 当前任务\n${input.taskDescription.trim()}`);
	includedSections.push("task");

	if (input.manifest.verificationCommands.length > 0) {
		sections.push(`## 推荐验证命令\n${input.manifest.verificationCommands.map((cmd) => `- \`${cmd}\``).join("\n")}`);
		includedSections.push("verification-commands");
	}

	return { prompt: sections.join("\n\n"), isolationLevel, includedSections };
}

/**
 * 纯只读对照判定：同时比较 v1 调度就绪结果、Phase 0 严格独立验收结果与事后领地巡检。
 * 不修改输入 `plan`、不写盘、不拦截任何实际操作。
 */
export function evaluateReadOnlyPodRun(input: ReadOnlyPodRunInput): ReadOnlyComparisonResult {
	const v1DeliveryReady = !input.plan.archived && getReadyPlanSteps(input.plan).some((step) => step.id === input.contract.delivery);
	const strictDeliveryDecision = evaluatePodDelivery({
		plan: input.plan,
		contract: input.contract,
		snapshot: input.snapshot,
		attempts: input.attempts,
		reports: input.reports,
	});
	const scopeGuard = evaluateScopeGuard(input.manifest, input.changes, input.baselineDirtyPaths ?? []);
	const isolationLevel = resolveIsolationLevel(input.agentMemoryEnabled);
	const discrepancies: string[] = [];

	if (v1DeliveryReady && strictDeliveryDecision !== "eligible") {
		discrepancies.push(`v1 认为可进入交付，但严格验收判定为 ${strictDeliveryDecision}`);
	}
	if (scopeGuard.verdict === "violation") {
		const paths = scopeGuard.violations.map((v) => `${v.zone}:${v.path}`).join(", ");
		discrepancies.push(`领地巡检存在越界修改（${paths}）`);
	} else if (scopeGuard.verdict === "warning") {
		const paths = scopeGuard.warnings.map((w) => w.path).join(", ");
		discrepancies.push(`领地巡检存在共享区或基线重叠修改，需人工复核（${paths}）`);
	}
	if (isolationLevel === "shared-memory-risk") {
		discrepancies.push("当前标记 agentMemoryEnabled=true，Verifier 存在跨会话记忆检索风险");
	}

	return {
		mode: "read-only",
		v1DeliveryReady,
		strictDeliveryDecision,
		scopeGuard,
		isolationLevel,
		discrepancies,
	};
}
