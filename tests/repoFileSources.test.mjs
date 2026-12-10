/**
 * repoFileSources 纯函数单元测试。
 *
 * 该模块是 AtomGit 通道删除后唯一的内容文件地址源：GitHub raw 直链。
 * 契约：路径按段编码保留斜杠、ref 参与编码、候选源只有 github 一项。
 */

import assert from "node:assert/strict";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

const { gitHubRawFileUrl, repoFileSourceEntries } = loadTsCommonJs("src/main/update/repoFileSources.ts");

test("gitHubRawFileUrl：仓库坐标固定为 XRXKA/PiDeck，ref 与路径直接进 path", () => {
	assert.equal(gitHubRawFileUrl("resources/extensions/pi-deck-todo.ts", "main"), "https://raw.githubusercontent.com/XRXKA/PiDeck/main/resources/extensions/pi-deck-todo.ts");
	assert.equal(gitHubRawFileUrl("CHANGELOG.md", "dev"), "https://raw.githubusercontent.com/XRXKA/PiDeck/dev/CHANGELOG.md");
});

test("gitHubRawFileUrl：路径按段编码但保留斜杠，特殊字符不逃出单段", () => {
	assert.equal(gitHubRawFileUrl("docs/我的 文件#1.md", "main"), "https://raw.githubusercontent.com/XRXKA/PiDeck/main/docs/%E6%88%91%E7%9A%84%20%E6%96%87%E4%BB%B6%231.md");
	assert.ok(gitHubRawFileUrl("README.md", "feat/x").endsWith("/feat%2Fx/README.md"));
});

test("repoFileSourceEntries：只返回 github 一个候选源", () => {
	const entries = repoFileSourceEntries("resources/pi-ai-catalog.json", "main");
	assert.equal(entries.length, 1);
	assert.equal(entries[0].id, "github");
	assert.equal(entries[0].url, gitHubRawFileUrl("resources/pi-ai-catalog.json", "main"));
});
