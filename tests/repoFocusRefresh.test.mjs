import assert from "node:assert/strict";
import { test } from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

const { DEFAULT_REPO_REFRESH_THROTTLE_MS, shouldThrottleRepoRefresh } = loadTsCommonJs("src/renderer/src/hooks/git/useRepoFocusRefresh.ts");

test("shouldThrottleRepoRefresh skips throttling before first scan and respects throttle window", () => {
	assert.equal(shouldThrottleRepoRefresh(0, 1000), false);
	assert.equal(shouldThrottleRepoRefresh(1000, 1000 + DEFAULT_REPO_REFRESH_THROTTLE_MS - 1), true);
	assert.equal(shouldThrottleRepoRefresh(1000, 1000 + DEFAULT_REPO_REFRESH_THROTTLE_MS), false);
});
