/**
 * 会话切换与侧栏目录热路径性能预算基准（借鉴 Winc `xtask/src/bench.rs`）。
 *
 * 用法：
 *   node scripts/benchSessionSwitch.mjs           # 打印各热路径 p50 / p95 / max 与预算对照
 *   node scripts/benchSessionSwitch.mjs --check   # 任一指标超出预算时返回非零退出码
 *
 * 完整 Electron 真机 DOM/JS Heap 审计请配合现有 E2E：
 *   npx playwright test e2e/performance-audit.spec.ts
 */
import { performance } from "node:perf_hooks";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadTsCommonJs } from "../tests/helpers/loadTsCommonJs.mjs";

const { retainMountedSessionIds } = loadTsCommonJs("src/renderer/src/components/session/soloPaneKeepAlive.ts");
const { shouldDowngradeMarkdownForPause } = loadTsCommonJs("src/renderer/src/components/session/markdownStreamPolicy.ts");
const { buildProjectFolderTree, collectFolderedSessionIds, orderFolderSessionIds } = loadTsCommonJs("src/renderer/src/components/sidebar/sessionFoldersModel.ts");
const { SessionFolderStore } = loadTsCommonJs("src/main/sessions/SessionFolderStore.ts");

const CHECK_MODE = process.argv.includes("--check");

function percentile(sorted, p) {
	if (sorted.length === 0) return 0;
	const index = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p));
	return sorted[index];
}

function runBench(name, iterations, budgetP95Ms, fn) {
	// Warmup to stabilize V8 inline caches.
	for (let i = 0; i < Math.min(20, iterations); i += 1) fn(i);
	const samples = [];
	let checksum = 0;
	for (let i = 0; i < iterations; i += 1) {
		const start = performance.now();
		checksum += Number(fn(i) ?? 0);
		samples.push(performance.now() - start);
	}
	samples.sort((a, b) => a - b);
	const p50 = percentile(samples, 0.5);
	const p95 = percentile(samples, 0.95);
	const max = samples[samples.length - 1];
	const ok = p95 <= budgetP95Ms;
	return { name, iterations, budgetP95Ms, p50, p95, max, ok, checksum };
}

function buildLargeFolderFixture(folderCount, sessionsPerFolder) {
	const folders = [];
	const available = new Set();
	const rankById = new Map();
	let rank = 0;
	for (let f = 0; f < folderCount; f += 1) {
		const sessionIds = [];
		for (let s = 0; s < sessionsPerFolder; s += 1) {
			const id = `s-${f}-${s}`;
			sessionIds.push(id);
			available.add(id);
			rankById.set(id, rank++);
		}
		folders.push({
			id: `f-${f}`,
			projectId: "p1",
			parentId: f === 0 ? null : `f-${Math.floor((f - 1) / 3)}`,
			name: `Folder ${f}`,
			createdAt: f,
			sessionIds,
		});
	}
	return { folders, available, rankById };
}

const results = [];

// 1. Keep-alive LRU computation across permanent tab switches.
const openTabs = Array.from({ length: 24 }, (_, i) => `tab-${i}`);
results.push(
	runBench("retainMountedSessionIds (24 open tabs)", 5000, 0.1, (i) => {
		const prev = openTabs.slice(0, 6);
		return retainMountedSessionIds(prev, openTabs[i % openTabs.length], openTabs).length;
	}),
);

// 2. Settled markdown pause guard (must stay O(1) and never downgrade settled full views).
results.push(
	runBench("shouldDowngradeMarkdownForPause (1k checks)", 1000, 0.5, () => {
		let count = 0;
		for (let i = 0; i < 1000; i += 1) {
			if (!shouldDowngradeMarkdownForPause({ isStreaming: false, settleFull: true, paused: (i & 1) === 0, background: (i & 2) === 0 })) {
				count += 1;
			}
		}
		return count;
	}),
);

// 3. Nested session folder tree build + collect + active sort ordering (large project: 40 folders / 480 sessions).
const fixture = buildLargeFolderFixture(40, 12);
results.push(
	runBench("folderTree+collect+sort (40 folders, 480 sessions)", 200, 2.0, () => {
		const tree = buildProjectFolderTree(fixture.folders, "p1", fixture.available);
		const ids = collectFolderedSessionIds(tree);
		const ordered = orderFolderSessionIds(tree[0].directSessionIds, fixture.rankById);
		return ids.size + ordered.length;
	}),
);

// 4. Folder search filter across 40 nested folders / 480 sessions.
const matchedIds = new Set(["s-39-11", "s-12-3", "s-0-0"]);
results.push(
	runBench("folderTree search filter (40 folders, 480 sessions)", 200, 2.0, () => {
		const tree = buildProjectFolderTree(fixture.folders, "p1", fixture.available, {
			matchedSessionIds: matchedIds,
			searchQuery: "ospf",
		});
		return tree.length;
	}),
);

// 5. Async folder inheritance persistence (edit/resend fork replacing source id in-place).
const tmpDir = mkdtempSync(join(tmpdir(), "pideck-bench-folders-"));
try {
	const store = new SessionFolderStore(join(tmpDir, "session-folders.json"));
	await store.load();
	await store.create({ projectId: "p1", name: "OSPF", sessionId: "cur-0" });
	let prevId = "cur-0";
	const inheritSamples = [];
	for (let i = 1; i <= 25; i += 1) {
		const nextId = `cur-${i}`;
		const start = performance.now();
		await store.inheritSession({ sourceSessionId: prevId, targetSessionId: nextId, replaceSource: true });
		inheritSamples.push(performance.now() - start);
		prevId = nextId;
	}
	inheritSamples.sort((a, b) => a - b);
	const p50 = percentile(inheritSamples, 0.5);
	const p95 = percentile(inheritSamples, 0.95);
	const max = inheritSamples[inheritSamples.length - 1];
	results.push({ name: "SessionFolderStore.inheritSession (atomic write)", iterations: 25, budgetP95Ms: 25.0, p50, p95, max, ok: p95 <= 25.0, checksum: prevId.length });
} finally {
	rmSync(tmpDir, { recursive: true, force: true });
}

console.log("[benchSessionSwitch] Results (ms):");
let failed = false;
for (const r of results) {
	const status = r.ok ? "PASS" : "FAIL";
	if (!r.ok) failed = true;
	console.log(`  [${status}] ${r.name.padEnd(52)} p50=${r.p50.toFixed(3)}  p95=${r.p95.toFixed(3)}  max=${r.max.toFixed(3)}  budget=${r.budgetP95Ms.toFixed(2)}`);
}

if (CHECK_MODE && failed) {
	console.error("[benchSessionSwitch] One or more benchmarks exceeded budget.");
	process.exit(1);
}
