import assert from "node:assert/strict";
import { test } from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

const { extractMarkdownHeadings, filterHeadingsByMaxLevel, findActiveVisibleHeadingIndex } = loadTsCommonJs("src/renderer/src/components/app/preview/markdownOutline.ts");
const toPlain = (value) => JSON.parse(JSON.stringify(value));

test("extractMarkdownHeadings extracts ATX headings 1-6 and cleans inline formatting", () => {
	const md = ["# Title **Bold**", "## `code` and [Link](https://example.com) ###", "### *Italic* and ~~Strike~~", "#### ![Alt](img.png) Heading 4", "##### Heading 5", "###### Heading 6"].join("\n");

	const result = toPlain(extractMarkdownHeadings(md));
	assert.deepEqual(
		result.map((h) => ({ level: h.level, text: h.text, index: h.index })),
		[
			{ level: 1, text: "Title Bold", index: 0 },
			{ level: 2, text: "code and Link", index: 1 },
			{ level: 3, text: "Italic and Strike", index: 2 },
			{ level: 4, text: "Alt Heading 4", index: 3 },
			{ level: 5, text: "Heading 5", index: 4 },
			{ level: 6, text: "Heading 6", index: 5 },
		],
	);
});

test("extractMarkdownHeadings ignores headings inside fenced code blocks", () => {
	const md = ["# Real Heading", "```bash", "# Not a heading", "## Also comment", "```", "~~~markdown", "# Not a heading either", "~~~", "## Next Heading"].join("\r\n");

	const result = toPlain(extractMarkdownHeadings(md));
	assert.deepEqual(
		result.map((h) => ({ level: h.level, text: h.text })),
		[
			{ level: 1, text: "Real Heading" },
			{ level: 2, text: "Next Heading" },
		],
	);
});

test("extractMarkdownHeadings returns empty array when no headings exist", () => {
	assert.deepEqual(toPlain(extractMarkdownHeadings("")), []);
	assert.deepEqual(toPlain(extractMarkdownHeadings("Just plain text\n\n- list item")), []);
});

test("filterHeadingsByMaxLevel filters headings up to selected level", () => {
	const headings = extractMarkdownHeadings("# A\n## B\n### C\n# D\n#### E");
	assert.deepEqual(
		toPlain(filterHeadingsByMaxLevel(headings, 1)).map((h) => h.text),
		["A", "D"],
	);
	assert.deepEqual(
		toPlain(filterHeadingsByMaxLevel(headings, 2)).map((h) => h.text),
		["A", "B", "D"],
	);
	assert.deepEqual(
		toPlain(filterHeadingsByMaxLevel(headings, 6)).map((h) => h.text),
		["A", "B", "C", "D", "E"],
	);
});

test("findActiveVisibleHeadingIndex maps hidden child heading to nearest visible ancestor", () => {
	const headings = extractMarkdownHeadings("# A\n## B\n### C\n# D");
	// 当前滚动在 ### C（index=2），但只显示 H1 时应高亮 # A（index=0）
	assert.equal(findActiveVisibleHeadingIndex(headings, 2, 1), 0);
	// 当前滚动在 # D（index=3），只显示 H1 时高亮 # D（index=3）
	assert.equal(findActiveVisibleHeadingIndex(headings, 3, 1), 3);
	// 显示至 H2 时，### C（index=2）向上回溯到 ## B（index=1）
	assert.equal(findActiveVisibleHeadingIndex(headings, 2, 2), 1);
	// 若文档只有 H2，只显示 H1 时返回 null
	const onlyH2 = extractMarkdownHeadings("## Only H2");
	assert.equal(findActiveVisibleHeadingIndex(onlyH2, 0, 1), null);
});
