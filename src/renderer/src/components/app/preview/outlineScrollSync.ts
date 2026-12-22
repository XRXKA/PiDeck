import { useEffect, type RefObject } from "react";

export const OUTLINE_SCROLL_THRESHOLD_PX = 64;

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
export function useScrollActiveOutlineItem(containerRef: RefObject<HTMLElement | null>, activeKey: string | number | null, enabled: boolean): void {
	useEffect(() => {
		if (!enabled || activeKey === null || activeKey === -1) return;
		const container = containerRef.current;
		const activeItem = container?.querySelector<HTMLElement>('[data-outline-active="true"]') ?? null;
		scrollOutlineItemIntoView(container, activeItem);
	}, [containerRef, activeKey, enabled]);
}
