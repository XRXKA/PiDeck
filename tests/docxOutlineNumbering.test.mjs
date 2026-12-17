import assert from "node:assert/strict";
import test from "node:test";
import { buildNumberedOutlineLabels } from "../src/renderer/src/components/app/preview/docxOutlineNumbering.ts";

test("buildNumberedOutlineLabels assigns hierarchical numbering and preserves existing numbers", () => {
	const labels = buildNumberedOutlineLabels([
		{ depth: 0, heading: { text: "编写目的" } },
		{ depth: 0, heading: { text: "设备基础" } },
		{ depth: 1, heading: { text: "系统操作基础" } },
		{ depth: 2, heading: { text: "系统操作基础简介" } },
		{ depth: 1, heading: { text: "系统登录" } },
		{ depth: 0, heading: { text: "3. 用户管理" } },
	]);
	assert.deepEqual(labels, ["1 编写目的", "2 设备基础", "2.1 系统操作基础", "2.1.1 系统操作基础简介", "2.2 系统登录", "3. 用户管理"]);
});
