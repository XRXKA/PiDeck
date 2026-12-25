#!/usr/bin/env node
/**
 * Phase 1 最小自治小组只读实验 CLI（不修改仓库文件、不写 <userData>/bot-groups.json）。
 * 直接经 loadTsCommonJs 加载 src/renderer/src/utils/modulePodRunner.ts，保证单一真相源。
 *
 * 用法：
 *   node scripts/modulePodExperiment.mjs snapshot [--manifest <path>] [--baseline <json>] [--out <json>]
 *   node scripts/modulePodExperiment.mjs render-prompt --experiment <E01..E05> --arm <control|treatment> --role <solo|builder|verifier> --phase <phase> --task <text-or-file> [--manifest <path>] [--complexity <trivial|standard|high-risk>] [--contract <json>] [--snapshot <id>] [--agent-memory <on|off>] [--raw]
 *   node scripts/modulePodExperiment.mjs evaluate --input <bundle.json> [--manifest <path>]
 */

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { loadTsCommonJs } from "../tests/helpers/loadTsCommonJs.mjs";

const DEFAULT_MANIFEST = "docs/module-pods-evolution/pods/bot-groups/module-manifest.json";
const { selectPhasesForComplexity, evaluateScopeGuard, assemblePodPrompt, evaluateReadOnlyPodRun, normalizeRepoPath } = loadTsCommonJs("src/renderer/src/utils/modulePodRunner.ts");

function parseArgs(argv) {
	const command = argv[0] ?? "";
	const flags = {};
	for (let i = 1; i < argv.length; i += 1) {
		const token = argv[i];
		if (!token.startsWith("--")) continue;
		const key = token.slice(2);
		const next = argv[i + 1];
		if (next === undefined || next.startsWith("--")) {
			flags[key] = true;
		} else {
			flags[key] = next;
			i += 1;
		}
	}
	return { command, flags };
}

function sha256Hex(value) {
	return createHash("sha256").update(value).digest("hex");
}

function runGit(args, options = {}) {
	return execFileSync("git", args, {
		encoding: options.buffer ? "buffer" : "utf8",
		maxBuffer: 64 * 1024 * 1024,
		stdio: ["ignore", "pipe", "pipe"],
	});
}

function loadJson(filePath) {
	return JSON.parse(readFileSync(resolve(filePath), "utf8"));
}

function readTextIfExists(value) {
	if (!value || typeof value !== "string") return "";
	const candidate = resolve(value);
	if (existsSync(candidate)) {
		try {
			return readFileSync(candidate, "utf8");
		} catch {
			return value;
		}
	}
	return value;
}

/** 解析 `git status --porcelain=v1 -z`，正确处理重命名/拷贝双路径。 */
function parsePorcelainZ(raw) {
	const tokens = raw.split("\0").filter((entry) => entry.length > 0);
	const entries = [];
	for (let i = 0; i < tokens.length; i += 1) {
		const token = tokens[i];
		const code = token.slice(0, 2);
		const targetPath = normalizeRepoPath(token.slice(3));
		if (code === "??") {
			entries.push({ path: targetPath, kind: "untracked" });
		} else if (code[0] === "R" || code[0] === "C") {
			const oldPath = i + 1 < tokens.length ? normalizeRepoPath(tokens[i + 1]) : undefined;
			i += 1;
			entries.push({ path: targetPath, kind: "renamed", ...(oldPath ? { oldPath } : {}) });
		} else if (code.includes("D")) {
			entries.push({ path: targetPath, kind: "deleted" });
		} else if (code.includes("A")) {
			entries.push({ path: targetPath, kind: "added" });
		} else {
			entries.push({ path: targetPath, kind: "modified" });
		}
	}
	return entries;
}

/** 为单条变更计算内容级摘要（用于区分“未变化基线脏文件”与“基线上叠加新改动”）。 */
function digestEntry(entry) {
	const hash = createHash("sha256");
	hash.update(`${entry.kind}\0${entry.oldPath ?? ""}\0${entry.path}\0`);
	if (entry.kind === "untracked") {
		const abs = resolve(entry.path);
		if (existsSync(abs)) {
			try {
				hash.update(readFileSync(abs));
			} catch (err) {
				hash.update(`unreadable:${String(err?.code ?? err)}`);
			}
		} else {
			hash.update("missing");
		}
		return hash.digest("hex");
	}
	try {
		hash.update(runGit(["diff", "--cached", "--binary", "--", entry.path], { buffer: true }));
		hash.update("\0WORKTREE\0");
		hash.update(runGit(["diff", "--binary", "--", entry.path], { buffer: true }));
	} catch {
		hash.update("diff-error");
	}
	return hash.digest("hex");
}

function captureSnapshot(manifestPath, baselinePath) {
	const manifest = loadJson(manifestPath);
	let head = "NO_HEAD";
	try {
		head = runGit(["rev-parse", "HEAD"]).trim();
	} catch {
		head = "NO_HEAD";
	}
	const porcelain = runGit(["status", "--porcelain=v1", "-z"]);
	const rawEntries = parsePorcelainZ(porcelain);
	const stagedDiff = runGit(["diff", "--cached", "--binary"], { buffer: true });
	const unstagedDiff = runGit(["diff", "--binary"], { buffer: true });

	const fileDigests = {};
	const snapshotHash = createHash("sha256");
	snapshotHash.update(`HEAD:${head}\0STAGED:`);
	snapshotHash.update(sha256Hex(stagedDiff));
	snapshotHash.update("\0UNSTAGED:");
	snapshotHash.update(sha256Hex(unstagedDiff));
	snapshotHash.update("\0ENTRIES:");

	const sortedEntries = [...rawEntries].sort((a, b) => a.path.localeCompare(b.path));
	for (const entry of sortedEntries) {
		const digest = digestEntry(entry);
		fileDigests[entry.path] = digest;
		snapshotHash.update(`${entry.path}:${digest}\0`);
	}
	const snapshotId = `ws-${head.slice(0, 8)}-${snapshotHash.digest("hex").slice(0, 16)}`;

	let baselineDirtyPaths = [];
	const changes = sortedEntries.map((entry) => ({ ...entry }));
	if (baselinePath) {
		const baseline = loadJson(baselinePath);
		const baselineDigests = baseline.fileDigests && typeof baseline.fileDigests === "object" ? baseline.fileDigests : {};
		baselineDirtyPaths = Object.keys(baselineDigests);
		for (const change of changes) {
			if (Object.hasOwn(baselineDigests, change.path) && baselineDigests[change.path] === fileDigests[change.path]) {
				change.unchangedFromBaseline = true;
			}
		}
	}

	const scopeGuard = evaluateScopeGuard(manifest, changes, baselineDirtyPaths);
	return {
		head,
		snapshotId,
		dirtyCount: changes.length,
		changes,
		fileDigests,
		scopeGuard,
		...(baselinePath ? { baselineSnapshotId: loadJson(baselinePath).snapshotId } : {}),
	};
}

function handleRenderPrompt(flags) {
	const manifest = loadJson(flags.manifest || DEFAULT_MANIFEST);
	const experimentId = String(flags.experiment || "E01");
	const arm = flags.arm === "control" ? "control" : "treatment";
	const role = flags.role === "verifier" || flags.role === "solo" ? flags.role : "builder";
	const phase = String(flags.phase || "develop");
	const complexity = flags.complexity === "trivial" || flags.complexity === "high-risk" ? flags.complexity : "standard";
	const taskDescription = readTextIfExists(String(flags.task || ""));
	if (!taskDescription.trim()) throw new Error("Missing required --task <text-or-file>");

	const phaseMode = experimentId === "E05" && arm === "treatment" ? "adaptive" : "fixed-6";
	const phases = selectPhasesForComplexity(complexity, phaseMode);

	// 默认：除 E03 control 外加载 MODULE.md；除 E04 control 外加载阶段 Skill。
	const includeModuleMemory = !(experimentId === "E03" && arm === "control");
	const includeStageSkills = !(experimentId === "E04" && arm === "control");

	const moduleMemoryContent = includeModuleMemory && existsSync(resolve(manifest.capsulePath)) ? readFileSync(resolve(manifest.capsulePath), "utf8") : undefined;

	const stageSkills = [];
	if (includeStageSkills) {
		const skillPaths = [...(manifest.skills?.domain ? [manifest.skills.domain] : []), ...(manifest.skills?.phases?.[phase] ?? [])];
		for (const relPath of skillPaths) {
			const abs = resolve(relPath);
			if (existsSync(abs)) {
				stageSkills.push({ name: basename(relPath, ".md"), content: readFileSync(abs, "utf8") });
			}
		}
	}

	const contractJson = flags.contract ? readTextIfExists(String(flags.contract)) : undefined;
	const agentMemoryEnabled = flags["agent-memory"] === "on" || flags["agent-memory"] === "true";

	const assembled = assemblePodPrompt({
		role,
		phase,
		taskDescription,
		manifest,
		moduleMemoryContent,
		stageSkills,
		contractJson,
		snapshotId: typeof flags.snapshot === "string" ? flags.snapshot : undefined,
		phases,
		agentMemoryEnabled,
		experimentId,
		arm,
	});

	if (flags.raw) {
		process.stdout.write(`${assembled.prompt}\n`);
		return;
	}
	process.stdout.write(
		`${JSON.stringify(
			{
				experimentId,
				arm,
				role,
				phase,
				complexity,
				phases,
				includeModuleMemory,
				includeStageSkills,
				isolationLevel: assembled.isolationLevel,
				includedSections: assembled.includedSections,
				prompt: assembled.prompt,
			},
			null,
			2,
		)}\n`,
	);
}

function main() {
	const { command, flags } = parseArgs(process.argv.slice(2));
	if (command === "snapshot") {
		const result = captureSnapshot(flags.manifest || DEFAULT_MANIFEST, typeof flags.baseline === "string" ? flags.baseline : undefined);
		const json = `${JSON.stringify(result, null, 2)}\n`;
		if (typeof flags.out === "string") {
			const outPath = resolve(flags.out);
			mkdirSync(dirname(outPath), { recursive: true });
			writeFileSync(outPath, json, "utf8");
		}
		process.stdout.write(json);
		return;
	}
	if (command === "render-prompt") {
		handleRenderPrompt(flags);
		return;
	}
	if (command === "evaluate") {
		if (typeof flags.input !== "string") throw new Error("Missing required --input <bundle.json>");
		const manifest = loadJson(flags.manifest || DEFAULT_MANIFEST);
		const bundle = loadJson(flags.input);
		const result = evaluateReadOnlyPodRun({ ...bundle, manifest });
		process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
		return;
	}
	throw new Error("Usage: node scripts/modulePodExperiment.mjs <snapshot|render-prompt|evaluate> [options]");
}

main();
