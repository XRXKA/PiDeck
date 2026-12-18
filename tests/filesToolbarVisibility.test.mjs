import assert from "node:assert/strict";
import { test } from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

function createStorage() {
	const map = new Map();
	return {
		getItem: (key) => (map.has(key) ? map.get(key) : null),
		setItem: (key, value) => map.set(key, String(value)),
		removeItem: (key) => map.delete(key),
	};
}

const localStorage = createStorage();
const { isFilesToolbarButtonVisible, readStoredHiddenFilesToolbarButtons, toggleFilesToolbarButton, writeStoredHiddenFilesToolbarButtons } = loadTsCommonJs("src/renderer/src/components/session/filesToolbarVisibility.ts", {
	globals: { localStorage },
});
const toPlain = (value) => JSON.parse(JSON.stringify(value));

test("toggleFilesToolbarButton hides and restores individual file toolbar modules", () => {
	const step1 = toPlain(toggleFilesToolbarButton([], "issueFilter"));
	assert.deepEqual(step1, ["issueFilter"]);
	assert.equal(isFilesToolbarButtonVisible(step1, "issueFilter"), false);
	assert.equal(isFilesToolbarButtonVisible(step1, "repoFilter"), true);

	const step2 = toPlain(toggleFilesToolbarButton(step1, "issueFilter"));
	assert.deepEqual(step2, []);
	assert.equal(isFilesToolbarButtonVisible(step2, "issueFilter"), true);
});

test("readStoredHiddenFilesToolbarButtons filters unknown ids and persists valid ones", () => {
	writeStoredHiddenFilesToolbarButtons(["repoFilter", "collapseAll"]);
	assert.deepEqual(toPlain(readStoredHiddenFilesToolbarButtons()), ["repoFilter", "collapseAll"]);

	localStorage.setItem("pideck:files-panel:hidden-toolbar-buttons", JSON.stringify(["sort", "unknown-id"]));
	assert.deepEqual(toPlain(readStoredHiddenFilesToolbarButtons()), ["sort"]);

	writeStoredHiddenFilesToolbarButtons([]);
	assert.deepEqual(toPlain(readStoredHiddenFilesToolbarButtons()), []);
});
