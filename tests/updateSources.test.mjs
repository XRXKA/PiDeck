/**
 * updateSources 更新源纯函数单测（GitHub 官方唯一通道）。
 * 守护仓库坐标与资产地址拼接；旧配置里的历史源 id 必须归一化到 GitHub 而不是抛错。
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";
import vm from "node:vm";

/** 用 TypeScript transpileModule 加载 TS 源码（项目测试惯例，见 updateServiceE2E.test.mjs）。 */
function loadTsModule(filePath, deps) {
	const source = readFileSync(filePath, "utf8");
	const output = ts.transpileModule(source, {
		compilerOptions: {
			module: ts.ModuleKind.CommonJS,
			target: ts.ScriptTarget.ES2022,
		},
		fileName: filePath,
	}).outputText;
	const module = { exports: {} };
	vm.runInNewContext(
		output,
		{
			module,
			exports: module.exports,
			require: (name) =>
				deps[name] ??
				(() => {
					throw new Error(`unexpected require: ${name}`);
				})(),
			console,
			URL,
		},
		{ filename: filePath },
	);
	return module.exports;
}

// shared/updateSources.ts 无 import，直接加载；main/update/updateSources.ts 依赖它。
const shared = loadTsModule("src/shared/updateSources.ts", {});
const mainModule = loadTsModule("src/main/update/updateSources.ts", {
	"../../shared/updateSources": shared,
	"../../shared/types/settings": { UpdateSourceId: undefined }, // 仅类型导入，运行时无碍
});

const { normalizeUpdateSource } = mainModule;
const { UPDATE_REPO, UPDATE_REPO_OWNER, RELEASES_LATEST_DOWNLOAD_PATH, gitHubReleasesBase, gitHubLatestDownloadBase } = shared;

test("仓库坐标指向 fork（XRXKA/PiDeck），不再有第二个 owner", () => {
	assert.equal(UPDATE_REPO_OWNER, "XRXKA");
	assert.equal(UPDATE_REPO, "PiDeck");
	assert.equal(gitHubReleasesBase(), "https://github.com/XRXKA/PiDeck");
	assert.equal(RELEASES_LATEST_DOWNLOAD_PATH, "/releases/latest/download");
	assert.equal(gitHubLatestDownloadBase(), "https://github.com/XRXKA/PiDeck/releases/latest/download");
});

test("normalizeUpdateSource: 已知 id 原样保留", () => {
	assert.equal(normalizeUpdateSource("github"), "github");
});

test("normalizeUpdateSource: 旧配置的历史值/非法值一律回退 github", () => {
	// 旧 settings.json 里可能存着已删除的镜像 id：不能崩，按 GitHub 处理
	assert.equal(normalizeUpdateSource("atomgit"), "github");
	assert.equal(normalizeUpdateSource("ghfast"), "github");
	assert.equal(normalizeUpdateSource("custom"), "github");
	assert.equal(normalizeUpdateSource("hacked-source"), "github");
	assert.equal(normalizeUpdateSource(undefined), "github");
	assert.equal(normalizeUpdateSource(null), "github");
	assert.equal(normalizeUpdateSource(42), "github");
	assert.equal(normalizeUpdateSource(""), "github");
});

test("shared/updateSources 不再导出镜像/自定义前缀相关符号", () => {
	for (const name of ["ATOMGIT_HOST", "ATOMGIT_API_HOST", "atomGitFeedUrl", "atomGitReleasesBase", "atomGitLatestReleaseApiUrl", "UPDATE_SOURCE_MIRRORS", "buildCustomSourceFeedUrl", "normalizeCustomMirrorHost"]) {
		assert.equal(name in shared, false, `shared/updateSources 不应再导出 ${name}`);
	}
});

test("main/update/updateSources 只保留读取兜底（不再生成 feed/latest 地址）", () => {
	for (const name of ["updateSourceFeedUrl", "updateSourceLatestReleaseUrl", "updateSourceOptions"]) {
		assert.equal(name in mainModule, false, `main/update/updateSources 不应再导出 ${name}`);
	}
});
