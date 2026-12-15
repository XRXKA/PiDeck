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
const { isGitToolbarButtonVisible, readStoredHiddenToolbarButtons, toggleGitToolbarButton, writeStoredHiddenToolbarButtons } = loadTsCommonJs("src/renderer/src/components/app/git/gitToolbarVisibility.ts", {
	globals: { localStorage },
});
const toPlain = (value) => JSON.parse(JSON.stringify(value));

test("toggleGitToolbarButton hides and restores individual toolbar buttons", () => {
	const step1 = toPlain(toggleGitToolbarButton([], "push"));
	assert.deepEqual(step1, ["push"]);
	assert.equal(isGitToolbarButtonVisible(step1, "push"), false);
	assert.equal(isGitToolbarButtonVisible(step1, "refresh"), true);

	const step2 = toPlain(toggleGitToolbarButton(step1, "push"));
	assert.deepEqual(step2, []);
	assert.equal(isGitToolbarButtonVisible(step2, "push"), true);
});

test("readStoredHiddenToolbarButtons filters unknown ids and persists valid ones", () => {
	writeStoredHiddenToolbarButtons(["branch", "pull"]);
	assert.deepEqual(toPlain(readStoredHiddenToolbarButtons()), ["branch", "pull"]);

	localStorage.setItem("pideck:git-panel:hidden-toolbar-buttons", JSON.stringify(["branch", "unknown-id"]));
	assert.deepEqual(toPlain(readStoredHiddenToolbarButtons()), ["branch"]);

	writeStoredHiddenToolbarButtons([]);
	assert.deepEqual(toPlain(readStoredHiddenToolbarButtons()), []);
});
