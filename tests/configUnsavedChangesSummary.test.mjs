import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";
import { configModalSource } from "./helpers/configModalSources.mjs";

const { summarizeConfigUnsavedChanges, formatConfigUnsavedMessage } = loadTsCommonJs("src/renderer/src/config/configUnsavedChangesSummary.ts");
const i18n = loadTsCommonJs("src/renderer/src/i18n.ts");
const configModal = configModalSource;
const configEnvironmentSwitch = readFileSync("src/renderer/src/config/ConfigEnvironmentSwitch.tsx", "utf8");

test("config:* 脏 tab 归 Pi 后端 + 对应导航名（完整列表、按目录顺序）", () => {
	const summary = summarizeConfigUnsavedChanges(["config:auth", "config:models", "security"]);
	assert.equal(summary.totalCount, 3);
	// 模块经 VM 加载，对象跨 realm，先映射成 [tabKey, itemKey] 原生数组再比较。
	assert.deepEqual(JSON.parse(JSON.stringify(summary.items.map((i) => [i.tabKey, i.itemKey]))), [
		["config.backend.pi", "config.nav.models"],
		["config.backend.pi", "config.nav.auth"],
		["config.backend.pi", "config.nav.security"],
	]);
});

test("同一导航重复上报只留一条，未知脏 key 不入清单", () => {
	const summary = summarizeConfigUnsavedChanges(["config:models", "config:models", "legacy:models:unknown"]);
	assert.equal(summary.totalCount, 1);
	assert.deepEqual(JSON.parse(JSON.stringify(summary.items.map((item) => item.itemKey))), ["config.nav.models"]);
});

test("无脏标记时返回 null，回退到通用未保存文案", () => {
	assert.equal(summarizeConfigUnsavedChanges([]), null);
	assert.equal(
		formatConfigUnsavedMessage(null, (key) => `#${key}`),
		"#config.unsavedMessage",
	);
});

test("多条脏 tab 时单行兜底文案带计数，插值用单花括号（t() 契约）", () => {
	const zh = String(i18n.exports?.rendererCopy ?? "");
	const summary = summarizeConfigUnsavedChanges(["config:models", "security"]);
	const text = formatConfigUnsavedMessage(summary, (key, params) => (params ? `${key}:${JSON.stringify(params)}` : key));
	assert.match(text, /count/);
	assert.doesNotMatch(zh, /\{\{tab\}\}/);
});

test("装配契约：关闭确认用点名列表，顶层分页有黄点来源", () => {
	assert.match(configModal, /configUnsavedSummary\?\.items\.map/);
	assert.match(configModal, /config\.unsavedListIntro/);
	// 顶层分页黄点：分页条已抽到 ConfigEnvironmentSwitch（环境下拉宿主），黄点由 piDirty 驱动。
	assert.match(configEnvironmentSwitch, /piDirty \? <span className="size-1\.5 shrink-0 rounded-full bg-warning"/);
	assert.match(configModal, /piDirty=\{hasPiDirty\}/);
});

test("装配契约：保存并关闭汇总全部脏来源（不再只存当前 tab）", () => {
	assert.match(configModal, /roots\.add\(key\)/);
	// 保存顺序必须经 orderDirtyKeysForSave：settings 最后保存，否则它的 force 重载
	// 会连带把 models/auth/raw 的未保存草稿冲成磁盘内容（保存并关闭路径同样适用）。
	assert.match(configModal, /for \(const key of orderDirtyKeysForSave\(roots\)\)/);
	assert.doesNotMatch(configModal, /for \(const key of roots\)/);
	assert.match(configModal, /saveByKey\(key\)/);
});
