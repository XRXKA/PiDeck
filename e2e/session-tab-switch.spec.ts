/**
 * 常驻会话切换行为与耗时基准（批次 A）：
 * 1. 默认行为测试（6 常驻标签）：A/B 交替切换时，C–F 隐藏栏的面板与已完成历史段落保持原 DOM 节点，无整批卸载重插；
 * 2. 默认行为测试（双会话分屏）：两栏同时可见、各自保持草稿与正文，切焦点不重置另一栏；
 * 3. opt-in 耗时基准（PIDECK_SESSION_SWITCH_BENCH=1）：2 / 6 / 7 / 12 标签轮换及 12 开切最近 2 个，
 *    输出 T1 / T2 / 命中率 / 段落替换 / 长任务 JSON 到 .tmp/session-tab-switch/<label>/。
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { expect, type Page } from "@playwright/test";
import { test } from "./mock-pi-fixture";
import { assertRendererBuildFresh, inspectRendererBuild, type RendererBuildEvidence } from "./renderer-build-freshness";
import { buildBench, openHistory, revealHistory, selectSeedProject, type BenchSession } from "./session-history-fixture";

const BENCH_ENABLED = process.env.PIDECK_SESSION_SWITCH_BENCH === "1";
const BENCH_LABEL = (process.env.PIDECK_SESSION_SWITCH_BENCH_LABEL ?? "run").replace(/[^\w.-]+/g, "-");
const SWITCH_COUNT = 60;
const SESSION_TAB_DRAG_MIME = "text/pideck-session-tab";
const SWITCH_SOURCES = ["src/renderer/src/components/session/SessionRuntimeInjector.tsx", "src/renderer/src/components/session/SoloSessionPane.tsx", "src/renderer/src/components/session/MarkdownStream.tsx"] as const;

let buildEvidence: RendererBuildEvidence | null = null;

function ensureFreshRendererBuild(): void {
	const evidence = inspectRendererBuild({
		repoRoot: process.cwd(),
		packaged: Boolean(process.env.PIDEK_E2E_EXECUTABLE_PATH),
		sourcePaths: SWITCH_SOURCES,
	});
	buildEvidence = evidence;
	if (evidence.status === "packaged-skipped") return;
	console.log(`[session-tab-switch] renderer=${evidence.status} entry=${evidence.entryScript.path} sha256=${evidence.entryScript.sha256 ?? "unknown"}`);
	assertRendererBuildFresh(evidence);
}

async function openTabsAndCollectMap(window: Page, sessions: readonly BenchSession[]): Promise<Record<string, string>> {
	const markerToSessionId: Record<string, string> = {};
	for (const session of sessions) {
		await openHistory(window, session);
		const sid = await window.evaluate((marker) => {
			const panes = Array.from(document.querySelectorAll<HTMLElement>("[data-solo-pane-id]"));
			const active = panes.find((el) => !el.hidden && (el.textContent ?? "").includes(marker));
			return active?.dataset.soloPaneId ?? "";
		}, session.endMarker);
		expect(sid, `会话 ${session.title} 应有活跃 [data-solo-pane-id]`).not.toBe("");
		markerToSessionId[session.endMarker] = sid;
	}
	return markerToSessionId;
}

async function dragSecondTabToRightSplit(window: Page, firstSessionId: string, secondSessionId: string): Promise<void> {
	const ok = await window.evaluate(
		({ firstId, secondId, mime }) => {
			const tab = document.querySelector<HTMLElement>(`.session-tabs-bar [role="tab"][data-session-id="${CSS.escape(secondId)}"]`);
			const target = document.querySelector<HTMLElement>(`[data-split-session-id="${CSS.escape(firstId)}"]`);
			if (!tab || !target) return false;
			const rect = target.getBoundingClientRect();
			const dt = new DataTransfer();
			dt.setData(mime, secondId);
			tab.dispatchEvent(new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer: dt }));
			const clientX = rect.left + rect.width * 0.92;
			const clientY = rect.top + rect.height * 0.5;
			target.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, clientX, clientY, dataTransfer: dt }));
			target.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, clientX, clientY, dataTransfer: dt }));
			tab.dispatchEvent(new DragEvent("dragend", { bubbles: true, cancelable: true, dataTransfer: dt }));
			return true;
		},
		{ firstId: firstSessionId, secondId: secondSessionId, mime: SESSION_TAB_DRAG_MIME },
	);
	expect(ok, "应成功定位会话 Tab 与分屏落点并派发拖拽事件").toBe(true);
	await expect(window.locator(`[data-split-session-id="${firstSessionId}"]`)).toBeVisible({ timeout: 10_000 });
	await expect(window.locator(`[data-split-session-id="${secondSessionId}"]`)).toBeVisible({ timeout: 10_000 });
}

test.describe("常驻标签切换：面板复用与后台稳定段落零替换", () => {
	const bench = !BENCH_ENABLED ? buildBench(6, 40, { projectName: "TabSwitch6", prefix: "TABSW" }) : null;

	test.use({
		seedProjects: async ({}, use) => use(bench ? [bench.project] : []),
		seedSessionFiles: async ({}, use) => use(bench?.files ?? []),
		seedSettings: async ({}, use) => use({ sidebarSessionPageSize: 50, sessionTabOpenMode: "permanent" }),
	});

	test.beforeAll(() => {
		if (!BENCH_ENABLED) ensureFreshRendererBuild();
	});

	test.afterAll(() => {
		if (bench) rmSync(bench.project.path, { recursive: true, force: true });
	});

	test("A/B 交替切换时 C–F 后台面板与已完成历史段落保持原 DOM 节点", async ({ window }) => {
		test.skip(BENCH_ENABLED || !bench, "bench 模式下跳过默认行为测试");
		test.setTimeout(120_000);
		await expect(window.locator("#boot-overlay")).toHaveCount(0, { timeout: 20_000 });
		await selectSeedProject(window, bench!);
		await revealHistory(window, bench!);
		const markerToSid = await openTabsAndCollectMap(window, bench!.sessions);
		const [sA, sB, ...backgroundSessions] = bench!.sessions;
		const bgIds = backgroundSessions.map((s) => markerToSid[s.endMarker]);

		const setup = await window.evaluate((ids) => {
			type HostRecord = { host: HTMLElement; paragraphs: HTMLElement[] };
			type PaneRecord = { pane: HTMLElement; hosts: HostRecord[]; removedParagraphs: number; addedParagraphs: number; observer: MutationObserver };
			const store = new Map<string, PaneRecord>();
			const counts: Record<string, number> = {};
			for (const id of ids) {
				const pane = document.querySelector<HTMLElement>(`[data-solo-pane-id="${CSS.escape(id)}"]`);
				if (!pane) throw new Error(`missing background pane ${id}`);
				const hostNodes = Array.from(pane.querySelectorAll<HTMLElement>(".assistant-text"));
				const hosts: HostRecord[] = hostNodes.map((host) => ({
					host,
					paragraphs: Array.from(host.querySelectorAll<HTMLElement>("p")),
				}));
				const record: PaneRecord = { pane, hosts, removedParagraphs: 0, addedParagraphs: 0, observer: undefined as unknown as MutationObserver };
				const countParagraphNodes = (nodes: NodeList): number => {
					let total = 0;
					for (const node of Array.from(nodes)) {
						if (!(node instanceof HTMLElement)) continue;
						if (node.tagName === "P") total += 1;
						else total += node.querySelectorAll("p").length;
					}
					return total;
				};
				const observer = new MutationObserver((mutations) => {
					for (const m of mutations) {
						if (m.type !== "childList") continue;
						record.removedParagraphs += countParagraphNodes(m.removedNodes);
						record.addedParagraphs += countParagraphNodes(m.addedNodes);
					}
				});
				for (const entry of hosts) {
					observer.observe(entry.host, { childList: true, subtree: true });
				}
				record.observer = observer;
				store.set(id, record);
				counts[id] = hosts.reduce((sum, entry) => sum + entry.paragraphs.length, 0);
			}
			(window as unknown as Record<string, unknown>).__tabSwitchWatch = store;
			return counts;
		}, bgIds);

		for (const id of bgIds) {
			expect(setup[id], `后台栏 ${id} 应已渲染稳定历史段落`).toBeGreaterThan(0);
		}

		// A / B 交替切换 6 次
		const sequence = [sA, sB, sA, sB, sA, sB];
		for (const target of sequence) {
			const targetSid = markerToSid[target.endMarker];
			const tab = window.locator(`.session-tabs-bar [role="tab"][data-session-id="${targetSid}"]`);
			await tab.click();
			await expect(tab).toHaveAttribute("aria-selected", "true");
			const activePane = window.locator(`[data-solo-pane-id="${targetSid}"]`);
			await expect(activePane).not.toHaveAttribute("hidden", "");
			await expect(activePane).toContainText(target.endMarker);
			await expect(activePane.locator(".composer .rich-input")).toHaveAttribute("contenteditable", "true");
			for (const bgId of bgIds) {
				await expect(window.locator(`[data-solo-pane-id="${bgId}"]`)).toHaveAttribute("hidden", "");
			}
		}

		const report = await window.evaluate(() => {
			type HostRecord = { host: HTMLElement; paragraphs: HTMLElement[] };
			type PaneRecord = { pane: HTMLElement; hosts: HostRecord[]; removedParagraphs: number; addedParagraphs: number; observer: MutationObserver };
			const store = (window as unknown as Record<string, Map<string, PaneRecord>>).__tabSwitchWatch;
			const rows: { id: string; paneReused: boolean; totalParagraphs: number; connectedParagraphs: number; virtualizedOutParagraphs: number; replacedParagraphs: number; removedMutations: number; addedMutations: number }[] = [];
			for (const [id, rec] of store.entries()) {
				rec.observer.disconnect();
				const curPane = document.querySelector<HTMLElement>(`[data-solo-pane-id="${CSS.escape(id)}"]`);
				let totalParagraphs = 0;
				let connectedParagraphs = 0;
				let virtualizedOutParagraphs = 0;
				let replacedParagraphs = 0;
				for (const entry of rec.hosts) {
					totalParagraphs += entry.paragraphs.length;
					if (!entry.host.isConnected) {
						virtualizedOutParagraphs += entry.paragraphs.length;
						continue;
					}
					for (const p of entry.paragraphs) {
						connectedParagraphs += 1;
						if (!p.isConnected) replacedParagraphs += 1;
					}
				}
				rows.push({ id, paneReused: curPane === rec.pane, totalParagraphs, connectedParagraphs, virtualizedOutParagraphs, replacedParagraphs, removedMutations: rec.removedParagraphs, addedMutations: rec.addedParagraphs });
			}
			delete (window as unknown as Record<string, unknown>).__tabSwitchWatch;
			return rows;
		});

		console.log("[session-tab-switch] background-paragraph-report", JSON.stringify(report));
		for (const row of report) {
			expect(row.paneReused, `后台面板 ${row.id} 应复用原 DOM 节点`).toBe(true);
			expect(row.connectedParagraphs, `后台面板 ${row.id} 应有仍挂载的稳定消息段落供核验`).toBeGreaterThan(0);
			expect(row.replacedParagraphs, `后台面板 ${row.id} 已挂载消息内的稳定段落不应被卸载重插（共检查 ${row.connectedParagraphs} 段，虚拟化卸载 ${row.virtualizedOutParagraphs} 段）`).toBe(0);
			expect(row.removedMutations, `后台面板 ${row.id} 不应产生段落 remove 变动`).toBe(0);
		}
	});
});

test.describe("双会话分屏独立实例与焦点切换", () => {
	const bench = !BENCH_ENABLED ? buildBench(2, 8, { projectName: "SplitFocus2", prefix: "SPLITF" }) : null;

	test.use({
		seedProjects: async ({}, use) => use(bench ? [bench.project] : []),
		seedSessionFiles: async ({}, use) => use(bench?.files ?? []),
		seedSettings: async ({}, use) => use({ sidebarSessionPageSize: 50, sessionTabOpenMode: "permanent" }),
	});

	test.beforeAll(() => {
		if (!BENCH_ENABLED) ensureFreshRendererBuild();
	});

	test.afterAll(() => {
		if (bench) rmSync(bench.project.path, { recursive: true, force: true });
	});

	test("两栏同时可见且各自保持草稿与正文，切焦点不重置另一栏", async ({ window }) => {
		test.skip(BENCH_ENABLED || !bench, "bench 模式下跳过默认行为测试");
		test.setTimeout(90_000);
		await expect(window.locator("#boot-overlay")).toHaveCount(0, { timeout: 20_000 });
		await selectSeedProject(window, bench!);
		await revealHistory(window, bench!);
		const markerToSid = await openTabsAndCollectMap(window, bench!.sessions);
		const [sA, sB] = bench!.sessions;
		const idA = markerToSid[sA.endMarker];
		const idB = markerToSid[sB.endMarker];

		await dragSecondTabToRightSplit(window, idB, idA);
		const paneA = window.locator(`[data-split-session-id="${idA}"]`);
		const paneB = window.locator(`[data-split-session-id="${idB}"]`);
		await expect(paneA).toContainText(sA.endMarker);
		await expect(paneB).toContainText(sB.endMarker);

		const composerA = paneA.locator(".composer .rich-input");
		const composerB = paneB.locator(".composer .rich-input");
		await composerA.click();
		await window.keyboard.type("draft-pane-a");
		await composerB.click();
		await window.keyboard.type("draft-pane-b");

		await composerA.click();
		await composerB.click();
		await expect(composerA).toContainText("draft-pane-a");
		await expect(composerB).toContainText("draft-pane-b");
		await expect(paneA).toContainText(sA.endMarker);
		await expect(paneB).toContainText(sB.endMarker);
	});
});

function percentile(values: number[], p: number): number {
	if (values.length === 0) return 0;
	const sorted = [...values].sort((a, b) => a - b);
	const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
	return Math.round(sorted[idx] * 10) / 10;
}

const benchDescribe = BENCH_ENABLED ? test.describe : test.describe.skip;
benchDescribe("常驻标签切换耗时基准（opt-in）", () => {
	const bench = BENCH_ENABLED ? buildBench(12, 40, { projectName: "TabBench12", prefix: "TABBENCH" }) : null;

	test.use({
		seedProjects: async ({}, use) => use(bench ? [bench.project] : []),
		seedSessionFiles: async ({}, use) => use(bench?.files ?? []),
		seedSettings: async ({}, use) => use({ sidebarSessionPageSize: 50, sessionTabOpenMode: "permanent" }),
	});

	test.beforeAll(() => {
		if (BENCH_ENABLED) ensureFreshRendererBuild();
	});

	test.afterAll(() => {
		if (bench) rmSync(bench.project.path, { recursive: true, force: true });
	});

	test("2/6/7/12 标签切换耗时基准", async ({ window }, testInfo) => {
		test.skip(!BENCH_ENABLED || !bench, "opt-in: set PIDECK_SESSION_SWITCH_BENCH=1");
		test.setTimeout(10 * 60_000);
		const pageErrors: string[] = [];
		window.on("pageerror", (error) => pageErrors.push(error.message));

		await expect(window.locator("#boot-overlay")).toHaveCount(0, { timeout: 20_000 });
		await selectSeedProject(window, bench!);
		await revealHistory(window, bench!);

		const scenarios = [
			{ name: "tabs-2-alternate", openCount: 2, cycleIndices: [0, 1] },
			{ name: "tabs-6-rotate", openCount: 6, cycleIndices: [0, 1, 2, 3, 4, 5] },
			{ name: "tabs-7-rotate", openCount: 7, cycleIndices: [0, 1, 2, 3, 4, 5, 6] },
			{ name: "tabs-12-rotate", openCount: 12, cycleIndices: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
			{ name: "tabs-12-recent-2", openCount: 12, cycleIndices: [10, 11] },
		];

		const markerToSid: Record<string, string> = {};
		let openedCount = 0;
		const summaryRows: Record<string, unknown>[] = [];

		for (const scenario of scenarios) {
			while (openedCount < scenario.openCount) {
				const s = bench!.sessions[openedCount];
				await openHistory(window, s);
				const sid = await window.evaluate((marker) => {
					const active = Array.from(document.querySelectorAll<HTMLElement>("[data-solo-pane-id]")).find((el) => !el.hidden && (el.textContent ?? "").includes(marker));
					return active?.dataset.soloPaneId ?? "";
				}, s.endMarker);
				expect(sid).not.toBe("");
				markerToSid[s.endMarker] = sid;
				openedCount += 1;
			}

			const cycle = scenario.cycleIndices.map((idx) => ({
				id: markerToSid[bench!.sessions[idx].endMarker],
				marker: bench!.sessions[idx].endMarker,
			}));

			// 预热一圈，确保所有目标已打开且进入稳态
			for (const item of cycle) {
				await window.locator(`.session-tabs-bar [role="tab"][data-session-id="${item.id}"]`).click();
				await expect(window.locator(`[data-solo-pane-id="${item.id}"]`)).toContainText(item.marker, { timeout: 15_000 });
			}
			await window.waitForTimeout(200);

			const result = await window.evaluate(
				async ({ cycleItems, switchCount }) => {
					const longTasks: { startTime: number; duration: number }[] = [];
					let obs: PerformanceObserver | null = null;
					try {
						obs = new PerformanceObserver((list) => {
							for (const entry of list.getEntries()) longTasks.push({ startTime: entry.startTime, duration: entry.duration });
						});
						obs.observe({ type: "longtask", buffered: false });
					} catch {
						obs = null;
					}
					const nextFrame = () => new Promise<number>((resolve) => requestAnimationFrame((ts) => resolve(ts)));
					const waitMs = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
					const paneRefs = new Map<string, HTMLElement>();
					for (const item of cycleItems) {
						const el = document.querySelector<HTMLElement>(`[data-solo-pane-id="${CSS.escape(item.id)}"]`);
						if (el) paneRefs.set(item.id, el);
					}
					const t1: number[] = [];
					const t2: number[] = [];
					let hits = 0;
					let failures = 0;
					let longTaskCount = 0;
					let maxLongTaskMs = 0;

					for (let i = 0; i < switchCount; i += 1) {
						const target = cycleItems[i % cycleItems.length];
						const prevEl = paneRefs.get(target.id);
						const tab = document.querySelector<HTMLElement>(`.session-tabs-bar [role="tab"][data-session-id="${CSS.escape(target.id)}"]`);
						if (!tab) {
							failures += 1;
							continue;
						}
						const start = performance.now();
						tab.click();
						let t1End = 0;
						let matchedPane: HTMLElement | null = null;
						for (let frame = 0; frame < 600; frame += 1) {
							await nextFrame();
							const selected = tab.getAttribute("aria-selected") === "true";
							const pane = document.querySelector<HTMLElement>(`[data-solo-pane-id="${CSS.escape(target.id)}"]`);
							if (selected && pane && !pane.hidden && (pane.textContent ?? "").includes(target.marker)) {
								t1End = performance.now();
								matchedPane = pane;
								break;
							}
						}
						if (!matchedPane) {
							failures += 1;
							continue;
						}
						if (prevEl && prevEl === matchedPane) hits += 1;
						paneRefs.set(target.id, matchedPane);
						await nextFrame();
						const t2End = performance.now();
						t1.push(Math.round((t1End - start) * 10) / 10);
						t2.push(Math.round((t2End - start) * 10) / 10);
						await waitMs(160);
						const windowEnd = t2End + 140;
						for (const lt of longTasks) {
							if (lt.startTime >= start && lt.startTime <= windowEnd) {
								longTaskCount += 1;
								if (lt.duration > maxLongTaskMs) maxLongTaskMs = lt.duration;
							}
						}
						longTasks.length = 0;
					}
					obs?.disconnect();
					return { t1, t2, hits, failures, longTaskCount, maxLongTaskMs: Math.round(maxLongTaskMs * 10) / 10 };
				},
				{ cycleItems: cycle, switchCount: SWITCH_COUNT },
			);

			expect(result.failures, `场景 ${scenario.name} 不应有失败或超时切换`).toBe(0);
			summaryRows.push({
				scenario: scenario.name,
				samples: result.t1.length,
				hits: result.hits,
				hitRate: Math.round((result.hits / Math.max(1, result.t1.length)) * 1000) / 10,
				t1MedianMs: percentile(result.t1, 50),
				t1P95Ms: percentile(result.t1, 95),
				t1MaxMs: percentile(result.t1, 100),
				t2MedianMs: percentile(result.t2, 50),
				t2P95Ms: percentile(result.t2, 95),
				t2MaxMs: percentile(result.t2, 100),
				longTaskCount: result.longTaskCount,
				maxLongTaskMs: result.maxLongTaskMs,
				rawT1: result.t1,
				rawT2: result.t2,
			});
		}

		expect(pageErrors).toEqual([]);
		const stamp = new Date().toISOString().replace(/[:.]/g, "-");
		const outPath = join(process.cwd(), ".tmp", "session-tab-switch", BENCH_LABEL, `repeat-${testInfo.repeatEachIndex + 1}-${stamp}.json`);
		mkdirSync(dirname(outPath), { recursive: true });
		writeFileSync(outPath, `${JSON.stringify({ label: BENCH_LABEL, repeatIndex: testInfo.repeatEachIndex + 1, createdAt: new Date().toISOString(), rendererBundle: buildEvidence, pageErrors, scenarios: summaryRows }, null, 2)}\n`, "utf8");
		console.log(`[session-tab-switch] report=${relative(process.cwd(), outPath)}`);
		for (const row of summaryRows) {
			console.log(`  ${String(row.scenario).padEnd(18)} n=${row.samples} hits=${row.hits}/${row.samples} T1 p50=${row.t1MedianMs} p95=${row.t1P95Ms} max=${row.t1MaxMs} | T2 p50=${row.t2MedianMs} p95=${row.t2P95Ms} | lt=${row.longTaskCount} maxLT=${row.maxLongTaskMs}`);
		}
	});
});
