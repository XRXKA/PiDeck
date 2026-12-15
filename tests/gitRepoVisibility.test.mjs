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
const { extractRepoIssueKey, filterReposByIssueAndVisibility, filterVisibleRepos, pruneHiddenRepoKeys, readStoredHiddenRepos, readStoredSelectedIssue, summarizeRepoIssues, toggleRepoVisibility, writeStoredHiddenRepos, writeStoredSelectedIssue } = loadTsCommonJs(
	"src/renderer/src/components/workspace/gitRepoVisibility.ts",
	{
		globals: { localStorage },
	},
);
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

test("extractRepoIssueKey prefers branch issue key and falls back to path/name", () => {
	assert.equal(extractRepoIssueKey({ key: "repo-a", label: "repo-a", branch: "bugfix/ason-965-fix" }), "ASON-965");
	assert.equal(extractRepoIssueKey({ key: "ASON-1008/ext-docs", label: "ext-docs", branch: "main" }), "ASON-1008");
	assert.equal(extractRepoIssueKey({ key: "plain-repo", label: "plain-repo", branch: "main" }), null);
});

test("summarizeRepoIssues and filterReposByIssueAndVisibility filter by issue and hidden repos", () => {
	const repos = [
		{ path: "ASON-965/ason-cli", issue: "ASON-965" },
		{ path: "ASON-965/ext-docs", issue: "ASON-965" },
		{ path: "ASON-1008/ason-cli", issue: "ASON-1008" },
	];
	assert.deepEqual(toPlain(summarizeRepoIssues(repos.map((r) => r.issue))), [
		{ issue: "ASON-1008", count: 1 },
		{ issue: "ASON-965", count: 2 },
	]);

	const filtered = toPlain(
		filterReposByIssueAndVisibility(
			repos,
			(r) => r.path,
			(r) => r.issue,
			["ASON-965/ext-docs"],
			"ASON-965",
		),
	);
	assert.deepEqual(filtered, [{ path: "ASON-965/ason-cli", issue: "ASON-965" }]);

	writeStoredSelectedIssue("local:proj-1", "ASON-965");
	assert.equal(readStoredSelectedIssue("local:proj-1"), "ASON-965");
	writeStoredSelectedIssue("local:proj-1", null);
	assert.equal(readStoredSelectedIssue("local:proj-1"), null);
});
