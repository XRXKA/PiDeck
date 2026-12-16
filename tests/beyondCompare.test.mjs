import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

const { BEYOND_COMPARE_NOT_FOUND_CODE, findBeyondCompareExecutable, openDiffInBeyondCompare } = loadTsCommonJs("src/main/editors/beyondCompare.ts");

test("findBeyondCompareExecutable returns first matching candidate path", async () => {
	const found = await findBeyondCompareExecutable({
		platform: "win32",
		checkFile: async (filePath) => filePath.endsWith("Beyond Compare 4\\BCompare.exe") || filePath.endsWith("Beyond Compare 4/BCompare.exe"),
		lookupRegistry: async () => null,
	});
	assert.ok(found);
	assert.match(found, /BCompare\.exe$/);
});

test("findBeyondCompareExecutable falls back to Windows registry when default paths miss", async () => {
	const found = await findBeyondCompareExecutable({
		platform: "win32",
		checkFile: async () => false,
		lookupRegistry: async () => "D:\\Tools\\Beyond Compare 5\\BCompare.exe",
	});
	assert.equal(found, "D:\\Tools\\Beyond Compare 5\\BCompare.exe");
});

test("openDiffInBeyondCompare writes temp files and launches executable", async () => {
	const tempRoot = mkdtempSync(join(tmpdir(), "pideck-bcomp-test-"));
	try {
		let launched = null;
		await openDiffInBeyondCompare(
			{
				fileName: "App.tsx",
				originalContent: "const a = 1;",
				modifiedContent: "const a = 2;",
			},
			{
				tempRoot,
				findExecutable: async () => "C:\\Program Files\\Beyond Compare 4\\BCompare.exe",
				checkFile: async () => false,
				launch: (exe, args) => {
					launched = { exe, args };
				},
			},
		);
		assert.ok(launched);
		assert.equal(launched.exe, "C:\\Program Files\\Beyond Compare 4\\BCompare.exe");
		assert.equal(launched.args.length, 2);
		assert.equal(readFileSync(launched.args[0], "utf8"), "const a = 1;");
		assert.equal(readFileSync(launched.args[1], "utf8"), "const a = 2;");
	} finally {
		rmSync(tempRoot, { recursive: true, force: true });
	}
});

test("openDiffInBeyondCompare throws BEYOND_COMPARE_NOT_FOUND when not installed", async () => {
	await assert.rejects(
		() =>
			openDiffInBeyondCompare(
				{
					fileName: "a.ts",
					originalContent: "1",
					modifiedContent: "2",
				},
				{ findExecutable: async () => null },
			),
		(error) => error instanceof Error && error.message === BEYOND_COMPARE_NOT_FOUND_CODE,
	);
});

test("openDiffInBeyondCompare passes localRightPath directly when file exists on disk", async () => {
	const tempRoot = mkdtempSync(join(tmpdir(), "pideck-bcomp-local-"));
	try {
		const realRight = join(tempRoot, "real-file.ts");
		let launched = null;
		await openDiffInBeyondCompare(
			{
				fileName: "real-file.ts",
				originalContent: "old",
				modifiedContent: "new",
				localRightPath: realRight,
			},
			{
				tempRoot,
				findExecutable: async () => "C:\\Program Files\\Beyond Compare 4\\BCompare.exe",
				checkFile: async (p) => p === realRight,
				launch: (exe, args) => {
					launched = { exe, args };
				},
			},
		);
		assert.ok(launched);
		assert.equal(launched.args[1], realRight);
	} finally {
		rmSync(tempRoot, { recursive: true, force: true });
	}
});
