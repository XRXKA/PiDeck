import assert from "node:assert/strict";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

const { ChangelogService, buildChangelogUrls, countChangelogVersions, looksLikeChangelog } = loadTsCommonJs("src/main/update/ChangelogService.ts");

/** 一份形态真实的 changelog 片段（本仓库实际格式：`## vX.Y.Z - 日期`）。 */
const REAL_CHANGELOG = `## v0.7.5-beta - 2026-09-09

### 🚀 新功能
- **侧栏会话悬浮预览卡片** — 悬停 1.5 秒弹出预览。

## v0.7.4 - 2026-09-08

### 🐛 修复
- **暗色模式选中态** — 改用 text-inverse。
`;

/**
 * 代理/镜像被劫持时 200 响应返回的 HTML 壳（含 captcha 字样）。
 * 这是本服务最关键的一条回归：200 响应绝不等于拿到内容。
 */
const HTML_SHELL = `<!DOCTYPE html>
<html lang="zh">
  <head>
    <meta charset="UTF-8">
    <title>captcha</title>
  </head>
  <body><div id="app"></div></body>
</html>`;

function jsonResponse(body, { status = 200 } = {}) {
	return {
		ok: status >= 200 && status < 300,
		status,
		arrayBuffer: async () => new TextEncoder().encode(body).buffer,
	};
}

/** GitHub raw 直链（与 buildChangelogUrls 的拼法保持一致）。 */
const GITHUB_RAW_URL = "https://raw.githubusercontent.com/XRXKA/PiDeck/main/CHANGELOG.zh-CN.md";

/** 按 URL 分派响应的 fetch 替身；未列出的 URL 抛网络错。 */
function fetchByUrl(map, calls = []) {
	return async (url, init) => {
		calls.push(String(url));
		const handler = map[String(url)];
		if (!handler) throw new Error(`unexpected fetch: ${url}`);
		return typeof handler === "function" ? handler(init) : handler;
	};
}

test("looksLikeChangelog accepts real markdown and rejects HTML shells", () => {
	assert.equal(looksLikeChangelog(REAL_CHANGELOG), true);
	// 反爬/劫持页：即使 HTTP 200 也必须拒
	assert.equal(looksLikeChangelog(HTML_SHELL), false);
	assert.equal(looksLikeChangelog(""), false);
	assert.equal(looksLikeChangelog("short"), false);
	// 大小写不敏感的前缀判断
	assert.equal(looksLikeChangelog("<!DOCTYPE html><html>captcha</html>"), false);
	// 正文里提到 HTML 不该被误杀（只查开头，不查全文）
	assert.equal(looksLikeChangelog(`${REAL_CHANGELOG}\n- 修复 <html> 标签渲染问题\n`), true);
});

test("countChangelogVersions counts ## vX.Y.Z headings", () => {
	assert.equal(countChangelogVersions(REAL_CHANGELOG), 2);
	assert.equal(countChangelogVersions("# 没有版本条目"), 0);
});

test("buildChangelogUrls only returns the GitHub raw file", () => {
	const zh = buildChangelogUrls({ branch: "main", language: "zh" });
	assert.equal(zh.length, 1);
	assert.equal(zh[0].id, "github");
	assert.equal(zh[0].url, GITHUB_RAW_URL);

	// 英文取 CHANGELOG.md（无 .zh-CN 后缀）
	const en = buildChangelogUrls({ branch: "main", language: "en" });
	assert.equal(en.length, 1);
	assert.match(en[0].url, /\/main\/CHANGELOG\.md$/);
	assert.doesNotMatch(en[0].url, /zh-CN/);

	// 分支可覆盖（dev 通道读 dev 分支的正文）
	const dev = buildChangelogUrls({ branch: "dev", language: "zh" });
	assert.match(dev[0].url, /\/dev\/CHANGELOG\.zh-CN\.md$/);
});

test("ChangelogService uses the GitHub raw body as-is (no decode layer)", async () => {
	const calls = [];
	const service = new ChangelogService({
		fetchImpl: fetchByUrl({ [GITHUB_RAW_URL]: jsonResponse(REAL_CHANGELOG) }, calls),
	});

	const result = await service.getChangelog("zh");
	assert.ok(result, "GitHub raw 应直接命中");
	assert.equal(result.source, "github");
	assert.equal(result.versionCount, 2);
	assert.equal(result.markdown, REAL_CHANGELOG);
	assert.equal(calls.length, 1);
});

test("ChangelogService rejects an HTML shell instead of caching it as markdown", async () => {
	const service = new ChangelogService({
		fetchImpl: fetchByUrl({ [GITHUB_RAW_URL]: jsonResponse(HTML_SHELL) }),
	});

	assert.equal(await service.getChangelog("zh"), null);
});

test("ChangelogService returns null when the fetch fails", async () => {
	const service = new ChangelogService({
		fetchImpl: fetchByUrl({
			[GITHUB_RAW_URL]: () => {
				throw new Error("network down");
			},
		}),
	});

	assert.equal(await service.getChangelog("zh"), null);
});

test("ChangelogService rejects oversized responses instead of buffering them", async () => {
	const huge = `${REAL_CHANGELOG}${"x".repeat(4_000)}`;
	const calls = [];
	const service = new ChangelogService({
		maxBytes: 1_000,
		fetchImpl: fetchByUrl({ [GITHUB_RAW_URL]: jsonResponse(huge) }, calls),
	});

	assert.equal(await service.getChangelog("zh"), null);
	assert.equal(calls.length, 1);
});

test("ChangelogService aborts a hung request via the timeout instead of hanging", async () => {
	const service = new ChangelogService({
		timeoutMs: 30,
		fetchImpl: (_url, init) =>
			new Promise((_resolve, reject) => {
				// 模拟挂起：只在 abort 信号触发时拒绝，验证超时确实生效
				init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
			}),
	});

	// 唯一源挂起 → 最终返回 null，而不是永远挂住
	assert.equal(await service.getChangelog("zh"), null);
});

test("changelogPageUrl points at the GitHub blob page for the fallback link", () => {
	const service = new ChangelogService({ branch: "main" });
	assert.equal(service.changelogPageUrl("zh"), "https://github.com/XRXKA/PiDeck/blob/main/CHANGELOG.zh-CN.md");
	assert.equal(service.changelogPageUrl("en"), "https://github.com/XRXKA/PiDeck/blob/main/CHANGELOG.md");
});
