import { join, resolve } from "node:path";
import type { Page } from "@playwright/test";
import { test, expect } from "./mock-pi-fixture";

/** 发版前核心链路：真实 Electron / IPC / 子进程，模型调用仅走本机 HTTP 替身。 */
const acpScript = resolve(__dirname, "fixtures", "release-mock-acp.mjs");

async function sendAndExpect(window: Page, prompt: string, reply: string) {
	const composer = window.locator(".composer .rich-input");
	await expect(composer).toHaveAttribute("contenteditable", "true", { timeout: 30_000 });
	await composer.click();
	await window.keyboard.type(prompt);
	await window.keyboard.press("Enter");
	await expect(window.locator(".message-timeline")).toContainText(reply, { timeout: 45_000 });
	await expect(window.locator(".composer-send-primary")).toHaveAttribute("aria-label", "发送", { timeout: 45_000 });
}

test.describe("release core: pi", () => {
	test.use({ seedSettings: { defaultAgentBackend: "pi", defaultAgentBackendManual: true, agentMemoryEnabled: false, checkUpdateOnStartup: false } });

	test("pi: 首发与续发均完成，真实 mock CLI 返回不同回复", async ({ window }) => {
		test.setTimeout(120_000);
		await expect(window.locator("#boot-overlay")).toHaveCount(0, { timeout: 20_000 });
		await sendAndExpect(window, "pi 冒烟第一轮", "Mock 回复：「pi 冒烟第一轮」流式渲染验证完成");
		await sendAndExpect(window, "pi 冒烟第二轮", "Mock 回复：「pi 冒烟第二轮」流式渲染验证完成");
	});
});

test.describe("release core: ACP", () => {
	test.use({
		seedSettings: {
			defaultAgentBackend: "pi",
			defaultAgentBackendManual: true,
			agentMemoryEnabled: false,
			checkUpdateOnStartup: false,
			acpEnabled: true,
			acpTools: [{ id: "release-smoke-acp", name: "Release Smoke ACP", command: process.execPath, args: [acpScript], enabled: true }],
		},
	});

	test("ACP: 从输入框切换工具，握手并完成两轮 stdio 消息", async ({ window }) => {
		test.setTimeout(120_000);
		await expect(window.locator("#boot-overlay")).toHaveCount(0, { timeout: 20_000 });
		await window.locator(".composer-bar-btn.backend").click();
		await window.getByRole("option", { name: "Release Smoke ACP" }).click();
		await expect(window.locator(".composer-bar-btn.backend")).toHaveAttribute("aria-label", "Release Smoke ACP");
		await sendAndExpect(window, "ACP 冒烟第一轮", "ACP 冒烟回复：ACP 冒烟第一轮");
		await sendAndExpect(window, "ACP 冒烟第二轮", "ACP 冒烟回复：ACP 冒烟第二轮");
	});
});
