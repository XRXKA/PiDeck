import assert from "node:assert/strict";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

const { computeParkedScrollSnapshot, createParkedScrollStore } = loadTsCommonJs("src/renderer/src/components/session/parkedPaneState.ts");

test("computeParkedScrollSnapshot computes scrollTop and bottom threshold accurately", () => {
	assert.equal(computeParkedScrollSnapshot({ scrollTop: 0, scrollHeight: 0, clientHeight: 500 }, 100), null);
	assert.equal(computeParkedScrollSnapshot({ scrollTop: 100, scrollHeight: 2000, clientHeight: 500 }, 100)?.wasAtBottom, false);
	assert.equal(computeParkedScrollSnapshot({ scrollTop: 1485, scrollHeight: 2000, clientHeight: 500 }, 100)?.wasAtBottom, true);
	assert.equal(computeParkedScrollSnapshot({ scrollTop: -10, scrollHeight: 2000, clientHeight: 500 }, 100)?.scrollTop, 0);
});

test("createParkedScrollStore enforces LRU eviction and prunes closed tabs", () => {
	const store = createParkedScrollStore(2);
	store.save("s1", { scrollTop: 120, wasAtBottom: false, savedAt: 1 });
	store.save("s2", { scrollTop: 240, wasAtBottom: false, savedAt: 2 });
	// Touch s1 so s2 becomes oldest.
	assert.equal(store.get("s1")?.scrollTop, 120);
	store.save("s3", { scrollTop: 360, wasAtBottom: false, savedAt: 3 });

	assert.equal(store.size(), 2);
	assert.equal(store.get("s2"), undefined);
	assert.equal(store.get("s1")?.scrollTop, 120);
	assert.equal(store.get("s3")?.scrollTop, 360);

	store.prune(new Set(["s3"]));
	assert.equal(store.size(), 1);
	assert.equal(store.get("s1"), undefined);
	assert.equal(store.get("s3")?.scrollTop, 360);
});
