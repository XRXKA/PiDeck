import assert from "node:assert/strict";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

const { findActiveHeadingIndexByTop, scrollOutlineItemIntoView, OUTLINE_SCROLL_THRESHOLD_PX } = loadTsCommonJs("src/renderer/src/components/app/preview/outlineScrollSync.ts", {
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

test("scrollOutlineItemIntoView adjusts only container scrollTop when active item is outside view", () => {
	const makeEl = (top, bottom, scrollTop = 100) => ({
		scrollTop,
		getBoundingClientRect: () => ({ top, bottom }),
	});

	// Already inside [100+16, 400-16] = [116, 384] -> untouched
	const visibleNav = makeEl(100, 400, 120);
	scrollOutlineItemIntoView(visibleNav, makeEl(150, 180), 16);
	assert.equal(visibleNav.scrollTop, 120);

	// Above visible area (top 80 < 116) -> scrolls up by 36
	const aboveNav = makeEl(100, 400, 200);
	scrollOutlineItemIntoView(aboveNav, makeEl(80, 108), 16);
	assert.equal(aboveNav.scrollTop, 164);

	// Below visible area (bottom 430 > 384) -> scrolls down by 46
	const belowNav = makeEl(100, 400, 50);
	scrollOutlineItemIntoView(belowNav, makeEl(402, 430), 16);
	assert.equal(belowNav.scrollTop, 96);

	// Null safety
	scrollOutlineItemIntoView(null, makeEl(0, 20));
	scrollOutlineItemIntoView(makeEl(0, 200), null);
});
