import { expect, type Page } from "@playwright/test";
import type { SeedProject } from "./fixtures";
import { makeSeedProject } from "./open-session";

export type BenchSession = {
	id: string;
	title: string;
	endMarker: string;
};

export type Bench = {
	project: SeedProject;
	sessions: BenchSession[];
	files: { projectPath: string; fileName: string; entries: unknown[] }[];
};

const BASE_TIMESTAMP = Date.UTC(2026, 0, 1, 8, 0, 0);

const FILLER = "合成历史段落：窗口失焦之后，渲染器仍保留已挂载的会话视图、消息节点与历史分页缓存；" + "这段文字只用于制造稳定的文本量，不包含任何真实会话内容、密钥或用户数据。";

function isoAt(offsetMs: number): string {
	return new Date(BASE_TIMESTAMP + offsetMs).toISOString();
}

function assistantBody(session: BenchSession, turn: number): string {
	const paragraphs = Array.from({ length: 24 }, (_, index) => {
		const tag = `${session.title}-${String(turn + 1).padStart(2, "0")}-${String(index + 1).padStart(2, "0")}`;
		return `第 ${turn + 1} 轮 · 第 ${index + 1} 段｜${FILLER}｜${tag}`;
	});
	return `${session.endMarker}\n\n${paragraphs.join("\n\n")}\n\n${session.endMarker}`;
}

export type BuildBenchOptions = {
	projectName?: string;
	prefix?: string;
};

export function buildBench(sessionCount: number, turns: number, options: BuildBenchOptions = {}): Bench {
	const projectName = options.projectName ?? "MemBench Project";
	const prefix = options.prefix ?? "MEMBENCH";
	const idPrefix = prefix.toLowerCase();
	const project = makeSeedProject(projectName);
	const sessions: BenchSession[] = Array.from({ length: sessionCount }, (_, index) => {
		const suffix = String(index + 1).padStart(2, "0");
		return {
			id: `${idPrefix}-h${suffix}`,
			title: `${prefix}-H${suffix}`,
			endMarker: `${prefix}-H${suffix}-END`,
		};
	});

	const files = sessions.map((session, sessionIndex) => {
		const entries: unknown[] = [
			{
				id: "session",
				type: "session",
				version: 3,
				parentId: null,
				name: session.title,
				cwd: project.path,
				timestamp: isoAt(sessionIndex * 60_000),
			},
		];
		let parentId = "session";
		for (let turn = 0; turn < turns; turn += 1) {
			const userId = `${session.id}-u${String(turn + 1).padStart(3, "0")}`;
			const assistantId = `${session.id}-a${String(turn + 1).padStart(3, "0")}`;
			entries.push({
				id: userId,
				parentId,
				type: "message",
				timestamp: isoAt(sessionIndex * 60_000 + turn * 120_000),
				message: {
					role: "user",
					content: [
						{
							type: "text",
							text: `继续合成历史：${session.title} 第 ${turn + 1} 轮。`,
						},
					],
				},
			});
			entries.push({
				id: assistantId,
				parentId: userId,
				type: "message",
				timestamp: isoAt(sessionIndex * 60_000 + turn * 120_000 + 30_000),
				message: {
					role: "assistant",
					content: [{ type: "text", text: assistantBody(session, turn) }],
				},
			});
			parentId = assistantId;
		}
		return {
			projectPath: project.path,
			// 每个文件必须显式命名：fixture 默认名按 cwd 生成，多个 seed 会互相覆盖。
			fileName: `${session.id}.jsonl`,
			entries,
		};
	});

	return { project, sessions, files };
}

export async function selectSeedProject(window: Page, bench: Bench): Promise<void> {
	await window.getByRole("tab", { name: "项目", exact: true }).click();
	const projectRow = window.getByRole("button", { name: new RegExp(bench.project.name) }).first();
	await expect(projectRow).toBeVisible({ timeout: 20_000 });
	// 项目主行同时选择项目并切换手风琴；新会话入口会 revealProject，把折叠状态收回展开。
	await projectRow.press("Enter");
	await window.waitForTimeout(400);
}

export async function startLiveAgent(window: Page): Promise<void> {
	const newSession = window.getByRole("button", { name: "新建会话", exact: true }).first();
	await expect(newSession).toBeVisible({ timeout: 20_000 });
	await newSession.click();
	const composer = window.locator(".composer .rich-input").first();
	await expect(composer).toHaveAttribute("contenteditable", "true", {
		timeout: 20_000,
	});
	await composer.click();
	await window.keyboard.type("MEMBENCH 基线");
	await window.keyboard.press("Enter");
	await expect(window.locator(".message-timeline").filter({ hasText: "流式渲染验证完成" }).first()).toContainText("流式渲染验证完成", { timeout: 60_000 });
}

export async function revealHistory(window: Page, bench: Bench): Promise<void> {
	await window.getByRole("tab", { name: "项目", exact: true }).click();
	const projectRow = window.getByRole("button", { name: new RegExp(bench.project.name) }).first();
	await projectRow.press("Enter");
	await window.waitForTimeout(300);
	// 项目行同时负责手风琴折叠：先看种子会话行是否已渲染，没有才点项目行展开。
	for (let attempt = 0; attempt < 3; attempt += 1) {
		const firstRow = window.getByRole("button", { name: new RegExp(bench.sessions[0].title) }).first();
		if ((await firstRow.count()) > 0) break;
		if ((await projectRow.count()) > 0) await projectRow.press("Enter");
		await window.waitForTimeout(800);
	}
	for (const session of bench.sessions) {
		await expect(window.getByRole("button", { name: new RegExp(session.title) })).toHaveCount(1, { timeout: 20_000 });
	}
}

export async function openHistory(window: Page, session: BenchSession): Promise<void> {
	const row = window.getByRole("button", { name: new RegExp(session.title) }).first();
	await row.click();
	await expect(window.locator(".message-timeline").filter({ hasText: session.endMarker }).first()).toContainText(session.endMarker, { timeout: 30_000 });
	await window.waitForTimeout(120);
}

export async function closeAllSessionTabs(window: Page): Promise<number> {
	let closed = 0;
	for (let guard = 0; guard < 80; guard += 1) {
		const clicked = await window.evaluate(() => {
			const button = document.querySelector('.session-tabs-bar [role="tab-close"]');
			if (!(button instanceof HTMLElement)) return false;
			button.click();
			return true;
		});
		if (!clicked) break;
		closed += 1;
		await window.waitForTimeout(150);
	}
	await expect(window.locator('.session-tabs-bar [role="tab"]')).toHaveCount(0, { timeout: 15_000 });
	return closed;
}
