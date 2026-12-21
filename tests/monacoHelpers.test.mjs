import assert from "node:assert/strict";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

function loadCache() {
	return loadTsCommonJs("src/renderer/src/components/app/monaco/monacoViewStateCache.ts");
}

function loadFindOptions() {
	return loadTsCommonJs("src/renderer/src/components/app/monaco/monacoFindOptions.ts");
}

test("monacoViewStateCache saves, restores, and evicts oldest entries past capacity", () => {
	const { saveCodeEditorViewState, restoreCodeEditorViewState, saveDiffEditorViewState, restoreDiffEditorViewState, __clearMonacoViewStateCachesForTest } = loadCache();
	__clearMonacoViewStateCachesForTest();

	const restored = [];
	const mockCodeEditor = (state) => ({
		saveViewState: () => state,
		restoreViewState: (s) => restored.push(s),
	});

	saveCodeEditorViewState("a.ts", mockCodeEditor({ scrollTop: 120 }));
	assert.equal(restoreCodeEditorViewState("a.ts", mockCodeEditor(null)), true);
	assert.deepEqual(restored, [{ scrollTop: 120 }]);
	assert.equal(restoreCodeEditorViewState("missing.ts", mockCodeEditor(null)), false);

	// 填充超过 64 条上限，最早未访问的条目应被淘汰
	for (let i = 0; i < 65; i += 1) {
		saveCodeEditorViewState(`file-${i}.ts`, mockCodeEditor({ i }));
	}
	assert.equal(restoreCodeEditorViewState("a.ts", mockCodeEditor(null)), false);
	assert.equal(restoreCodeEditorViewState("file-64.ts", mockCodeEditor(null)), true);

	const restoredDiff = [];
	const mockDiffEditor = (state) => ({
		saveViewState: () => state,
		restoreViewState: (s) => restoredDiff.push(s),
	});
	saveDiffEditorViewState("diff:b.ts", mockDiffEditor({ modified: { scrollTop: 80 } }));
	assert.equal(restoreDiffEditorViewState("diff:b.ts", mockDiffEditor(null)), true);
	assert.deepEqual(restoredDiff, [{ modified: { scrollTop: 80 } }]);
});

test("MONACO_FIND_OPTIONS disables autoFindInSelection and extra top space while seeding from selection", () => {
	const { MONACO_FIND_OPTIONS } = loadFindOptions();
	assert.equal(MONACO_FIND_OPTIONS.addExtraSpaceOnTop, false);
	assert.equal(MONACO_FIND_OPTIONS.autoFindInSelection, "never");
	assert.equal(MONACO_FIND_OPTIONS.seedSearchStringFromSelection, "selection");
});
