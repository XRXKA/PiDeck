import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

const { createDefaultAppSettings } = loadTsCommonJs("src/shared/types/settings.ts");

/** 隔离目录加载设置，避免默认值测试读写真实桌面配置。 */
function makeStore(t) {
	const root = mkdtempSync(join(tmpdir(), "pideck-auto-backend-"));
	const userData = join(root, "userData");
	const home = join(root, "home");
	mkdirSync(userData);
	mkdirSync(home);
	// SettingsStore 的落盘合并窗口用 .unref() 定时器（不阻塞应用退出）。在 node:test 里
	// 事件循环无其它句柄时会先 drain，测试的 await 被判定为「永不结算」。这里挂一个
	// 每秒一次的空 interval 作为保活句柄，纯测试侧垫片，不改被测语义。
	const keepAlive = setInterval(() => undefined, 1_000);
	t.after(() => {
		clearInterval(keepAlive);
		rmSync(root, { recursive: true, force: true });
	});
	const { SettingsStore } = loadTsCommonJs("src/main/settings/SettingsStore.ts", {
		stubs: {
			electron: {
				app: { getPath: (key) => (key === "userData" ? userData : home) },
				BrowserWindow: class {},
				Menu: { setApplicationMenu: () => undefined },
			},
			"../logging/sharedLogger": { getAppLogger: () => undefined },
			"../git/gitExecutable": { setConfiguredGitPath: () => undefined },
		},
	});
	return { SettingsStore, filePath: join(userData, "settings.json") };
}

test("默认后端初始为自动模式：manual=false，默认值仍是 pi", () => {
	const settings = createDefaultAppSettings();
	assert.equal(settings.defaultAgentBackend, "pi");
	assert.equal(settings.defaultAgentBackendManual, false);
});

test("老配置残留已下线的后端：加载时回落 pi，manual 仍为 false", async (t) => {
	const { SettingsStore, filePath } = makeStore(t);
	writeFileSync(filePath, JSON.stringify({ installationType: "installed", chatContentWidthPct: 80, defaultAgentBackend: "retired-backend" }));
	const store = new SettingsStore();
	await store.load();
	assert.equal(store.get().defaultAgentBackend, "pi", "未知后端不得透传到界面，回落到 pi");
	assert.equal(store.get().defaultAgentBackendManual, false);
});

test("用户手动选过后端：manual=true 落盘并在重载后保留（自动逻辑不得再改写）", async (t) => {
	const { SettingsStore, filePath } = makeStore(t);
	const store = new SettingsStore();
	await store.load();
	// 落盘带合并窗口（unref 定时器），测试里显式 flush 才能确定读到磁盘。
	const pending = store.update({ defaultAgentBackend: "acp", defaultAgentBackendManual: true });
	await store.flushPendingSave();
	await pending;
	assert.equal(JSON.parse(readFileSync(filePath, "utf8")).defaultAgentBackendManual, true);
	const reloaded = new SettingsStore();
	await reloaded.load();
	assert.equal(reloaded.get().defaultAgentBackend, "acp");
	assert.equal(reloaded.get().defaultAgentBackendManual, true);
});

test("manual 只接受布尔值：非法入参不写盘（避免自动选择被意外锁死）", async (t) => {
	const { SettingsStore } = makeStore(t);
	const store = new SettingsStore();
	await store.load();
	const pending = store.update({ defaultAgentBackendManual: "yes" });
	await store.flushPendingSave();
	await pending;
	assert.equal(store.get().defaultAgentBackendManual, false);
});

test("设置页手选后端会同时置 manual，保住用户的选择", () => {
	const commonTab = readFileSync("src/renderer/src/components/app/settings/CommonTab.tsx", "utf8");
	assert.match(commonTab, /defaultAgentBackend:\s*value as AppSettings\["defaultAgentBackend"\],\s*defaultAgentBackendManual:\s*true/);
});
