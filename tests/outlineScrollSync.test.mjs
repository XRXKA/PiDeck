import assert from "node:assert/strict";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

const { createOutlineJumpGuard, findActiveHeadingIndexByTop, scrollOutlineItemIntoView, OUTLINE_JUMP_LOCK_MS, OUTLINE_SCROLL_THRESHOLD_PX } = loadTsCommonJs("src/renderer/src/components/app/preview/outlineScrollSync.ts", {
	stubs: {
		react: { useEffect: () => {} },
	},
});

test("findActiveHeadingIndexByTop picks the last heading at or above the threshold", () => {
	assert.equal(findActiveHeadingIndexByTop([]), -1);
	assert.equal(findActiveHeadingIndexByTop([200, 500, 900]), 0);
	assert.equal(findActiveHeadingIndexByTop([-400, -100, OUTLINE_SCROLL_THRESHOLD_PX, 180]), 2);
	assert.equal(findActiveHeadingIndexByTop([-800, -400, -100]), 2);
	assert.equal(findActiveHeadingIndexByTop([-50, 10, 65], 48), 1);
});

test("scrollOutlineItemIntoView centers the active item inside the outline container and clamps bounds", () => {
	const makeEl = (top, bottom, scrollTop = 100, scrollHeight = 1000, clientHeight = 300) => ({
		scrollTop,
		scrollHeight,
		clientHeight,
		getBoundingClientRect: () => ({ top, bottom, height: bottom - top }),
	});

	// Container [100, 400] center = 250; item [236, 264] center = 250 -> untouched
	const centeredNav = makeEl(100, 400, 120);
	scrollOutlineItemIntoView(centeredNav, makeEl(236, 264));
	assert.equal(centeredNav.scrollTop, 120);

	// Item above center: item [136, 164] center = 150 -> delta = -100 -> scrolls up to 100
	const aboveNav = makeEl(100, 400, 200);
	scrollOutlineItemIntoView(aboveNav, makeEl(136, 164));
	assert.equal(aboveNav.scrollTop, 100);

	// Item below center (even if visible near the bottom!): item [356, 384] center = 370 -> delta = +120 -> scrolls down to 170
	const belowNav = makeEl(100, 400, 50);
	scrollOutlineItemIntoView(belowNav, makeEl(356, 384));
	assert.equal(belowNav.scrollTop, 170);

	// Clamps to [0, scrollHeight - clientHeight]
	const topClampNav = makeEl(100, 400, 20, 1000, 300);
	scrollOutlineItemIntoView(topClampNav, makeEl(136, 164));
	assert.equal(topClampNav.scrollTop, 0);

	const bottomClampNav = makeEl(100, 400, 650, 1000, 300);
	scrollOutlineItemIntoView(bottomClampNav, makeEl(356, 384));
	assert.equal(bottomClampNav.scrollTop, 700);

	// Null safety
	scrollOutlineItemIntoView(null, makeEl(0, 20));
	scrollOutlineItemIntoView(makeEl(0, 200), null);
});

test("createOutlineJumpGuard suppresses programmatic scroll sync and outline auto-scroll until finished, expired, or cancelled by user", () => {
	const guard = createOutlineJumpGuard();
	assert.equal(guard.isJumping(1000), false);
	assert.equal(guard.consumeSkipAutoScroll(), false);

	guard.beginJump(1000);
	assert.equal(guard.isJumping(1000), true);
	assert.equal(guard.isJumping(1000 + OUTLINE_JUMP_LOCK_MS - 1), true);
	assert.equal(guard.consumeSkipAutoScroll(), true);
	assert.equal(guard.consumeSkipAutoScroll(), false);

	// scrollend stops scroll-sync lock without disturbing other state
	guard.finishScroll();
	assert.equal(guard.isJumping(1200), false);

	// Timeout automatically clears jump lock
	guard.beginJump(2000);
	assert.equal(guard.isJumping(2000 + OUTLINE_JUMP_LOCK_MS), false);

	// User scroll immediately cancels both scroll lock and skip-auto-scroll flag
	guard.beginJump(3000);
	guard.cancelJump();
	assert.equal(guard.isJumping(3001), false);
	assert.equal(guard.consumeSkipAutoScroll(), false);
});
