import { useEffect, type RefObject } from "react";

export const OUTLINE_SCROLL_THRESHOLD_PX = 64;
export const OUTLINE_JUMP_LOCK_MS = 1800;
export const OUTLINE_LEVELS: readonly { maxLevel: 1 | 2 | 3 | 6; label: string }[] = [
	{ maxLevel: 1, label: "H1" },
	{ maxLevel: 2, label: "H2" },
	{ maxLevel: 3, label: "H3" },
	{ maxLevel: 6, label: "all" },
];

const USER_SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);

export type OutlineJumpGuard = {
	beginJump: (now?: number) => void;
	cancelJump: () => void;
	finishScroll: () => void;
	isJumping: (now?: number) => boolean;
	consumeSkipAutoScroll: () => boolean;
};

/**
 * Coordinates click-to-jump from the outline into the document so programmatic
 * (especially smooth) scrolling does not overwrite the active section or yank
 * the outline sidebar away from the user's cursor.
 */
export function createOutlineJumpGuard(): OutlineJumpGuard {
	let jumpUntil = 0;
	let skipAutoScroll = false;
	return {
		beginJump(now = Date.now()) {
			jumpUntil = now + OUTLINE_JUMP_LOCK_MS;
			skipAutoScroll = true;
		},
		cancelJump() {
			jumpUntil = 0;
			skipAutoScroll = false;
		},
		finishScroll() {
			jumpUntil = 0;
		},
		isJumping(now = Date.now()) {
			if (jumpUntil === 0) return false;
			if (now >= jumpUntil) {
				jumpUntil = 0;
				return false;
			}
			return true;
		},
		consumeSkipAutoScroll() {
			if (!skipAutoScroll) return false;
			skipAutoScroll = false;
			return true;
		},
	};
}

/**
 * Bind user-scroll cancellation (`wheel`/`touchstart`/`pointerdown`/nav keys)
 * and `scrollend` completion onto a document scroll container.
 */
export function bindOutlineJumpGuardEvents(container: HTMLElement, guard: OutlineJumpGuard): () => void {
	const onUserScroll = () => guard.cancelJump();
	const onKeyDown = (event: KeyboardEvent) => {
		if (USER_SCROLL_KEYS.has(event.key)) guard.cancelJump();
	};
	const onScrollEnd = () => guard.finishScroll();
	container.addEventListener("wheel", onUserScroll, { passive: true });
	container.addEventListener("touchstart", onUserScroll, { passive: true });
	container.addEventListener("pointerdown", onUserScroll, { passive: true });
	container.addEventListener("keydown", onKeyDown, { passive: true });
	container.addEventListener("scrollend", onScrollEnd, { passive: true });
	return () => {
		container.removeEventListener("wheel", onUserScroll);
		container.removeEventListener("touchstart", onUserScroll);
		container.removeEventListener("pointerdown", onUserScroll);
		container.removeEventListener("keydown", onKeyDown);
		container.removeEventListener("scrollend", onScrollEnd);
	};
}

/**
 * Given each heading's top offset relative to the scroll container top,
 * return the active section index (the last heading at or above `threshold`).
 */
export function findActiveHeadingIndexByTop(tops: readonly number[], threshold = OUTLINE_SCROLL_THRESHOLD_PX): number {
	if (tops.length === 0) return -1;
	let current = 0;
	for (let i = 0; i < tops.length; i += 1) {
		if (tops[i] <= threshold) current = i;
		else break;
	}
	return current;
}

/**
 * Scroll only the outline container so the active item sits vertically centered in the outline box.
 * Uses `scrollTop` math instead of `scrollIntoView()` to avoid scrolling the document/workbench.
 */
export function scrollOutlineItemIntoView(container: HTMLElement | null, item: HTMLElement | null): void {
	if (!container || !item) return;
	const containerRect = container.getBoundingClientRect();
	const itemRect = item.getBoundingClientRect();
	const containerCenter = containerRect.top + containerRect.height / 2;
	const itemCenter = itemRect.top + itemRect.height / 2;
	const delta = itemCenter - containerCenter;
	if (Math.abs(delta) < 1) return;
	const maxScrollTop = Math.max(0, container.scrollHeight - container.clientHeight);
	const nextScrollTop = Math.min(maxScrollTop, Math.max(0, container.scrollTop + delta));
	container.scrollTop = nextScrollTop;
}

/**
 * Keep the currently active outline button (`[data-outline-active="true"]`) scrolled into view
 * whenever the active section changes or the outline becomes visible.
 */
export function useScrollActiveOutlineItem(containerRef: RefObject<HTMLElement | null>, activeKey: string | number | null, enabled: boolean, guardRef?: RefObject<OutlineJumpGuard>): void {
	useEffect(() => {
		if (!enabled || activeKey === null || activeKey === -1) return;
		if (guardRef?.current.consumeSkipAutoScroll()) return;
		const container = containerRef.current;
		const activeItem = container?.querySelector<HTMLElement>('[data-outline-active="true"]') ?? null;
		scrollOutlineItemIntoView(container, activeItem);
	}, [containerRef, activeKey, enabled, guardRef]);
}
