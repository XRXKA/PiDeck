import assert from "node:assert/strict";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

const { extractLineQuote, formatReviewCommentsPrompt, isDiffReviewCommentOutdated } = loadTsCommonJs("src/renderer/src/utils/diffReviewComments.ts");
const { getRetractablePromptsInRestoreOrder } = loadTsCommonJs("src/renderer/src/utils/queuedPromptQueue.ts");
const { buildPromptCacheSummary } = loadTsCommonJs("src/renderer/src/components/session/trajectory/TrajectoryCacheChart.tsx");

test("extractLineQuote clamps ranges and respects maxLines", () => {
	const src = ["a", "b", "c", "d", "e"].join("\n");
	assert.equal(extractLineQuote(src, 2, 4), "b\nc\nd");
	assert.equal(extractLineQuote(src, 0, 99, 2), "a\nb");
	assert.equal(extractLineQuote("", 1, 3), "");
});

test("isDiffReviewCommentOutdated detects changed text on anchored side only", () => {
	const oldSrc = "line1\nold2\nline3";
	const newSrc = "line1\nnew2\nline3";
	const comment = {
		id: "c1",
		filePath: "src/a.ts",
		side: "new",
		startLine: 2,
		endLine: 2,
		quote: "new2",
		body: "check",
		createdAt: 1,
	};
	assert.equal(isDiffReviewCommentOutdated(comment, oldSrc, newSrc), false);
	assert.equal(isDiffReviewCommentOutdated(comment, oldSrc, "line1\nchanged\nline3"), true);
});

test("formatReviewCommentsPrompt formats XML block and marks outdated entries", () => {
	const xml = formatReviewCommentsPrompt(
		[
			{
				id: "c1",
				filePath: 'src/"a".ts',
				side: "new",
				startLine: 10,
				endLine: 12,
				quote: "const x = 1;",
				body: "rename x",
				createdAt: 1,
			},
		],
		new Set(["c1"]),
	);
	assert.match(xml, /^<review-comments>/);
	assert.match(xml, /file="src\/&quot;a&quot;\.ts"/);
	assert.match(xml, /side="new" lines="10-12" outdated="true"/);
	assert.match(xml, /const x = 1;/);
	assert.match(xml, /rename x/);
	assert.equal(formatReviewCommentsPrompt([]), "");
});

test("getRetractablePromptsInRestoreOrder skips sending/unknown and reverses order", () => {
	const queue = [
		{ id: "1", status: "pending" },
		{ id: "2", status: "sending" },
		{ id: "3", status: "failed" },
		{ id: "4", status: "unknown" },
		{ id: "5", status: "pending" },
	];
	const order = getRetractablePromptsInRestoreOrder(queue).map((item) => item.id);
	assert.deepEqual(order, ["5", "3", "1"]);
});

test("buildPromptCacheSummary computes hit rate and flags sharp drops", () => {
	const records = [
		{ id: "r1", turnIndex: 0, usage: { inputTokens: 200, outputTokens: 50, cacheReadTokens: 800 } }, // 80%
		{ id: "r2", turnIndex: 1, usage: { inputTokens: 100, outputTokens: 50, cacheReadTokens: 900 } }, // 90%
		{ id: "r3", turnIndex: 2, usage: { inputTokens: 900, outputTokens: 50, cacheReadTokens: 100 } }, // 10% -> break!
		{ id: "r4", turnIndex: 3 }, // ignored
	];
	const summary = buildPromptCacheSummary(records);
	assert.equal(summary.points.length, 3);
	assert.equal(summary.breakCount, 1);
	assert.equal(summary.points[2].cacheBreak, true);
	assert.equal(summary.totalPromptTokens, 3000);
	assert.equal(summary.totalCacheReadTokens, 1800);
	assert.ok(Math.abs(summary.overallHitRate - 0.6) < 1e-6);
});
