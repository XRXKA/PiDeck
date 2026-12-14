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
const { filterVisibleRepos, pruneHiddenRepoKeys, readStoredHiddenRepos, toggleRepoVisibility, writeStoredHiddenRepos } = loadTsCommonJs("src/renderer/src/components/workspace/gitRepoVisibility.ts", {
	globals: { localStorage },
});
const toPlain = (value) => JSON.parse(JSON.stringify(value));

test("toggleRepoVisibility hides and restores repository keys", () => {
	const afterHide = toPlain(toggleRepoVisibility([], "packages/api"));
	assert.deepEqual(afterHide, ["packages/api"]);
	const afterSecondHide = toPlain(toggleRepoVisibility(afterHide, "packages/web"));
	assert.deepEqual(afterSecondHide, ["packages/api", "packages/web"]);
	const afterShow = toPlain(toggleRepoVisibility(afterSecondHide, "packages/api"));
	assert.deepEqual(afterShow, ["packages/web"]);
});

test("filterVisibleRepos keeps non-hidden repos and defaults new repos to visible", () => {
	const repos = [{ path: "" }, { path: "packages/api" }, { path: "packages/web" }];
	const visible = toPlain(filterVisibleRepos(repos, (r) => r.path, ["packages/api"]));
	assert.deepEqual(visible, [{ path: "" }, { path: "packages/web" }]);
});

test("pruneHiddenRepoKeys removes stale keys that no longer exist", () => {
	const pruned = toPlain(pruneHiddenRepoKeys(["", "deleted-repo", "packages/web"], ["", "packages/api", "packages/web"]));
	assert.deepEqual(pruned, ["", "packages/web"]);
});

test("readStoredHiddenRepos and writeStoredHiddenRepos round-trip and clear empty lists", () => {
	writeStoredHiddenRepos("local:proj-1", ["packages/api"]);
	assert.deepEqual(toPlain(readStoredHiddenRepos("local:proj-1")), ["packages/api"]);

	writeStoredHiddenRepos("local:proj-1", []);
	assert.deepEqual(toPlain(readStoredHiddenRepos("local:proj-1")), []);
});
