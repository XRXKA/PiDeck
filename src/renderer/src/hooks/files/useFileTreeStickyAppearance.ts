import { useLayoutEffect, type RefObject } from "react";
import type { FileTreeNode } from "../../../../shared/types";

/**
 * 解析文件树的真实纵向滚动容器：
 * `.files-panel` 带 `overflow-x: hidden` + `flex: 1` + `min-height: 0`，按 CSS 规范
 * 其 `overflow-y` 计算值为 `auto`，实际上由面板自身承担滚动（外层 `.drawer-content-frame`
 * 的 `scrollTop` 恒为 0）。若未来面板改为 `visible/clip` 把滚动上移，再回退到外层容器。
 */
function resolveFileTreeScrollContainer(panel: HTMLElement): HTMLElement {
	const { overflowY } = getComputedStyle(panel);
	if (overflowY === "auto" || overflowY === "scroll") return panel;
	return panel.closest<HTMLElement>(".drawer-content-frame") ?? panel;
}

/** 只给真正吸顶的最后一行加底部阴影，并标记吸顶态（目录行与工具栏）供壁纸模式按需启用毛玻璃遮罩。 */
export function useFileTreeStickyAppearance(panelRef: RefObject<HTMLDivElement | null>, files: readonly FileTreeNode[], expandedDirs: Set<string>, enabled: boolean) {
	useLayoutEffect(() => {
		const panel = panelRef.current;
		if (!panel || !enabled) return;
		const scrollContainer = resolveFileTreeScrollContainer(panel);
		const toolbar = panel.querySelector<HTMLElement>("[data-file-tree-toolbar]");
		const rows = Array.from(panel.querySelectorAll<HTMLButtonElement>("[data-file-sticky-level]"));
		let frame: number | null = null;

		const measure = () => {
			frame = null;
			const viewportTop = scrollContainer.getBoundingClientRect().top + scrollContainer.clientTop;
			if (toolbar) {
				const toolbarStuck = String(scrollContainer.scrollTop > 1);
				if (toolbar.dataset.fileToolbarStuck !== toolbarStuck) toolbar.dataset.fileToolbarStuck = toolbarStuck;
			}
			// 先读完几何再写标记，避免滚动过程中读写交错。父容器保留目录的自然位置，
			// 而 sticky 行被浏览器移到顶部；只有两者错开且行到达吸顶槽位才算真正吸顶。
			const pinned = rows.map((row) => {
				const top = row.getBoundingClientRect().top;
				const naturalTop = row.parentElement?.getBoundingClientRect().top ?? top;
				const stickyTop = viewportTop + Number.parseFloat(getComputedStyle(row).top);
				return top > naturalTop + 1 && Math.abs(top - stickyTop) < 1;
			});
			const lastPinnedIndex = pinned.lastIndexOf(true);
			for (const [index, row] of rows.entries()) {
				// 值未变化不写 dataset：attribute 写入每次都会触发样式失效与变更记录，
				// 滚动帧里对全部行无条件写 = 持续无谓 DOM churn（行多时可测量）。
				const stuck = String(pinned[index]);
				const stickyLast = String(index === lastPinnedIndex);
				if (row.dataset.fileStuck !== stuck) row.dataset.fileStuck = stuck;
				if (row.dataset.fileStickyLast !== stickyLast) row.dataset.fileStickyLast = stickyLast;
			}
		};
		const schedule = () => {
			if (frame === null) frame = requestAnimationFrame(measure);
		};
		const observer = new ResizeObserver(schedule);
		observer.observe(scrollContainer);
		if (scrollContainer !== panel) observer.observe(panel);
		for (const row of rows) {
			if (row.parentElement) observer.observe(row.parentElement);
		}
		scrollContainer.addEventListener("scroll", schedule, { passive: true });
		measure();

		return () => {
			scrollContainer.removeEventListener("scroll", schedule);
			observer.disconnect();
			if (frame !== null) cancelAnimationFrame(frame);
			if (toolbar) delete toolbar.dataset.fileToolbarStuck;
			for (const row of rows) {
				delete row.dataset.fileStuck;
				delete row.dataset.fileStickyLast;
			}
		};
	}, [panelRef, files, expandedDirs, enabled]);
}
