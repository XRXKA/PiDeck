/**
 * Markdown 预览视图的文本搜索高亮与用户选区荧光笔高亮工具。
 *
 * 仅操作容器内纯文本节点（Text Node），跳过已存在的标记与 script/style，
 * 跨内联标签选区按文本节点逐段包裹，避免 surroundContents 抛 DOMException。
 */

const SEARCH_MATCH_ATTR = "data-pideck-search-match";
const SEARCH_ACTIVE_ATTR = "data-pideck-search-active";
const USER_HIGHLIGHT_ATTR = "data-pideck-user-highlight";

function unwrapMarks(container: HTMLElement, selector: string): void {
	const marks = Array.from(container.querySelectorAll<HTMLElement>(selector));
	for (const mark of marks) {
		const parent = mark.parentNode;
		if (!parent) continue;
		while (mark.firstChild) {
			parent.insertBefore(mark.firstChild, mark);
		}
		parent.removeChild(mark);
		parent.normalize();
	}
}

function collectTextNodes(container: HTMLElement, skipSelector: string): Text[] {
	const nodes: Text[] = [];
	const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, {
		acceptNode(node) {
			const parent = node.parentElement;
			if (!parent) return NodeFilter.FILTER_REJECT;
			if (parent.closest(`script, style, ${skipSelector}`)) return NodeFilter.FILTER_REJECT;
			if (!node.nodeValue) return NodeFilter.FILTER_REJECT;
			return NodeFilter.FILTER_ACCEPT;
		},
	});
	let current = walker.nextNode();
	while (current) {
		nodes.push(current as Text);
		current = walker.nextNode();
	}
	return nodes;
}

/** 清除容器内所有搜索高亮标记。 */
export function clearSearchHighlights(container: HTMLElement): void {
	unwrapMarks(container, `mark[${SEARCH_MATCH_ATTR}]`);
}

/** 在容器文本节点中匹配关键词并高亮，返回全部命中 `<mark>` 列表。 */
export function applySearchHighlights(container: HTMLElement, rawQuery: string): HTMLElement[] {
	clearSearchHighlights(container);
	const query = rawQuery.trim();
	if (!query) return [];
	const lowerQuery = query.toLowerCase();
	const textNodes = collectTextNodes(container, `mark[${SEARCH_MATCH_ATTR}]`);
	const matches: HTMLElement[] = [];

	for (const textNode of textNodes) {
		const text = textNode.nodeValue ?? "";
		const lowerText = text.toLowerCase();
		let searchFrom = 0;
		const ranges: Array<[number, number]> = [];
		while (searchFrom < lowerText.length) {
			const idx = lowerText.indexOf(lowerQuery, searchFrom);
			if (idx < 0) break;
			ranges.push([idx, idx + query.length]);
			searchFrom = idx + query.length;
		}
		if (ranges.length === 0) continue;

		const fragment = document.createDocumentFragment();
		let cursor = 0;
		for (const [start, end] of ranges) {
			if (start > cursor) {
				fragment.appendChild(document.createTextNode(text.slice(cursor, start)));
			}
			const mark = document.createElement("mark");
			mark.setAttribute(SEARCH_MATCH_ATTR, "true");
			mark.textContent = text.slice(start, end);
			fragment.appendChild(mark);
			matches.push(mark);
			cursor = end;
		}
		if (cursor < text.length) {
			fragment.appendChild(document.createTextNode(text.slice(cursor)));
		}
		textNode.parentNode?.replaceChild(fragment, textNode);
	}

	return matches;
}

/** 更新当前焦点的搜索命中项，并滚动到视口中央。 */
export function setActiveSearchMatch(matches: HTMLElement[], activeIndex: number): void {
	for (let i = 0; i < matches.length; i++) {
		const mark = matches[i];
		if (i === activeIndex) {
			mark.setAttribute(SEARCH_ACTIVE_ATTR, "true");
			mark.scrollIntoView({ block: "center", behavior: "smooth" });
		} else {
			mark.removeAttribute(SEARCH_ACTIVE_ATTR);
		}
	}
}

/**
 * 切换当前选区的阅读高亮：
 * - 若选区位于已有高亮内，则取消该段高亮；
 * - 否则将选区内的文本节点逐段包裹为阅读高亮。
 * 返回操作后容器内阅读高亮数量。
 */
export function toggleSelectionHighlight(container: HTMLElement): number {
	const selection = window.getSelection();
	if (!selection || selection.rangeCount === 0) return countUserHighlights(container);
	const range = selection.getRangeAt(0);
	if (!container.contains(range.commonAncestorContainer)) return countUserHighlights(container);

	// 兼容折叠光标在 mark 内、或拖选覆盖一个/多个 mark（commonAncestorContainer 可能落到父级 <p> 上）
	const intersectingMarks = Array.from(container.querySelectorAll<HTMLElement>(`mark[${USER_HIGHLIGHT_ATTR}]`)).filter((mark) => {
		if (mark.contains(range.startContainer) || mark.contains(range.endContainer)) return true;
		return !range.collapsed && range.intersectsNode(mark);
	});
	if (intersectingMarks.length > 0) {
		const firstParent = intersectingMarks[0].parentNode;
		const firstStartNode = intersectingMarks[0].firstChild;
		const lastMark = intersectingMarks[intersectingMarks.length - 1];
		const lastEndNode = lastMark.lastChild;
		const lastEndLen = lastEndNode?.textContent?.length ?? 0;
		for (const mark of intersectingMarks) {
			const parent = mark.parentNode;
			if (!parent) continue;
			while (mark.firstChild) {
				parent.insertBefore(mark.firstChild, mark);
			}
			parent.removeChild(mark);
		}
		firstParent?.normalize();
		if (firstStartNode && lastEndNode && firstStartNode.isConnected && lastEndNode.isConnected) {
			const nextRange = document.createRange();
			nextRange.setStart(firstStartNode, 0);
			nextRange.setEnd(lastEndNode, lastEndNode.nodeType === Node.TEXT_NODE ? lastEndLen : lastEndNode.childNodes.length);
			selection.removeAllRanges();
			selection.addRange(nextRange);
		}
		return countUserHighlights(container);
	}

	if (range.collapsed) return countUserHighlights(container);

	const textNodes = collectTextNodes(container, `mark[${USER_HIGHLIGHT_ATTR}], mark[${SEARCH_MATCH_ATTR}]`);
	const targets: Array<{ node: Text; start: number; end: number }> = [];
	for (const node of textNodes) {
		if (!range.intersectsNode(node)) continue;
		const len = node.nodeValue?.length ?? 0;
		const start = node === range.startContainer ? range.startOffset : 0;
		const end = node === range.endContainer ? range.endOffset : len;
		if (end > start) targets.push({ node, start, end });
	}
	if (targets.length === 0) return countUserHighlights(container);

	const createdMarks: HTMLElement[] = [];
	for (const { node, start, end } of targets) {
		const text = node.nodeValue ?? "";
		const fragment = document.createDocumentFragment();
		if (start > 0) fragment.appendChild(document.createTextNode(text.slice(0, start)));
		const mark = document.createElement("mark");
		mark.setAttribute(USER_HIGHLIGHT_ATTR, "true");
		mark.textContent = text.slice(start, end);
		fragment.appendChild(mark);
		createdMarks.push(mark);
		if (end < text.length) fragment.appendChild(document.createTextNode(text.slice(end)));
		node.parentNode?.replaceChild(fragment, node);
	}

	// 保留选区覆盖新生成的高亮标记，用户紧接着再点一次高亮按钮即可直接取消
	if (createdMarks.length > 0) {
		const nextRange = document.createRange();
		nextRange.setStartBefore(createdMarks[0]);
		nextRange.setEndAfter(createdMarks[createdMarks.length - 1]);
		selection.removeAllRanges();
		selection.addRange(nextRange);
	}
	return countUserHighlights(container);
}

/** 清除全部阅读高亮标记。 */
export function clearUserHighlights(container: HTMLElement): void {
	unwrapMarks(container, `mark[${USER_HIGHLIGHT_ATTR}]`);
}

/** 统计容器内阅读高亮节点数量。 */
export function countUserHighlights(container: HTMLElement): number {
	return container.querySelectorAll(`mark[${USER_HIGHLIGHT_ATTR}]`).length;
}
