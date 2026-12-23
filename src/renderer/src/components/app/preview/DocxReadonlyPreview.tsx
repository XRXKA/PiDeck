import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { renderAsync } from "docx-preview";
import { ChevronDown, ChevronUp, ListTree, Loader2, PanelRightClose, X } from "lucide-react";
import { t } from "../../../i18n";
import { cn } from "../../../lib/utils";
import { registerEditorFindHandler } from "../../../utils/editorFindBridge";
import { registerEditorHighlightHandlers } from "../../../utils/editorHighlightBridge";
import { isEditorFindShortcut } from "../../../utils/editorFindShortcut";
import { isEditableTarget } from "../../../utils/fileSearchTrigger";
import { Button } from "../../ui-shadcn/button";
import { buildNumberedOutlineLabels, computeOutlineNumbers } from "./docxOutlineNumbering";
import { bindOutlineJumpGuardEvents, createOutlineJumpGuard, findActiveHeadingIndexByTop, OUTLINE_LEVELS, useScrollActiveOutlineItem } from "./outlineScrollSync";
import { findActiveVisibleHeadingIndex } from "./markdownOutline";
import { stepViewerZoom } from "./fileViewerZoom";

type DocxHeadingNode = {
	id: string;
	level: 1 | 2 | 3 | 4 | 5 | 6;
	text: string;
	element: HTMLElement;
};

function escapeDocxStyleClass(styleId: string, className = "docx"): string {
	return `${className}_${styleId.replace(/[ .]+/g, "-").replace(/[&]+/g, "and").toLowerCase()}`;
}

type ParsedDocxStyle = {
	id?: string | null;
	name?: string | null;
	target?: string | null;
	basedOn?: string | null;
	paragraphProps?: { outlineLevel?: number | null };
};

function buildHeadingStyleMapFromDoc(doc: { stylesPart?: { styles?: ParsedDocxStyle[] } } | null | undefined, className = "docx"): Map<string, 1 | 2 | 3 | 4 | 5 | 6> {
	const result = new Map<string, 1 | 2 | 3 | 4 | 5 | 6>();
	const styles = doc?.stylesPart?.styles;
	if (!Array.isArray(styles)) return result;

	const directLevel = new Map<string, 1 | 2 | 3 | 4 | 5 | 6>();
	const basedOn = new Map<string, string>();

	for (const style of styles) {
		if (style.target !== "p" || !style.id) continue;
		if (style.basedOn) basedOn.set(style.id, style.basedOn);
		const outlineLevel = style.paragraphProps?.outlineLevel;
		if (typeof outlineLevel === "number" && Number.isFinite(outlineLevel) && outlineLevel >= 0) {
			directLevel.set(style.id, Math.min(6, Math.max(1, outlineLevel + 1)) as 1 | 2 | 3 | 4 | 5 | 6);
			continue;
		}
		const nameMatch = /^heading\s*([1-6])$/i.exec((style.name ?? "").trim());
		if (nameMatch) {
			directLevel.set(style.id, Number(nameMatch[1]) as 1 | 2 | 3 | 4 | 5 | 6);
		}
	}

	const resolveLevel = (id: string, depth = 0): (1 | 2 | 3 | 4 | 5 | 6) | undefined => {
		if (directLevel.has(id)) return directLevel.get(id);
		if (depth >= 5) return undefined;
		const parent = basedOn.get(id);
		return parent ? resolveLevel(parent, depth + 1) : undefined;
	};

	for (const style of styles) {
		if (style.target !== "p" || !style.id) continue;
		const lvl = resolveLevel(style.id);
		if (lvl) result.set(escapeDocxStyleClass(style.id, className), lvl);
	}
	return result;
}

function detectHeadingLevel(el: HTMLElement, styleClassMap: ReadonlyMap<string, 1 | 2 | 3 | 4 | 5 | 6>): (1 | 2 | 3 | 4 | 5 | 6) | null {
	const tag = el.tagName.toLowerCase();
	if (/^h[1-6]$/.test(tag)) return Number(tag[1]) as 1 | 2 | 3 | 4 | 5 | 6;
	for (const cls of el.classList) {
		const mapped = styleClassMap.get(cls.toLowerCase());
		if (mapped) return mapped;
	}
	const cls = el.className;
	if (typeof cls !== "string") return null;
	if (/(?:^|[\s_-])toc\d*(?:$|[\s_-])/i.test(cls)) return null;
	const m = /(?:^|[\s_-])heading[-_ ]?([1-6])(?:$|[\s_-])/i.exec(cls);
	if (m) return Number(m[1]) as 1 | 2 | 3 | 4 | 5 | 6;
	return null;
}

function extractRenderedHeadings(root: HTMLElement, styleClassMap: ReadonlyMap<string, 1 | 2 | 3 | 4 | 5 | 6>): DocxHeadingNode[] {
	const nodes: DocxHeadingNode[] = [];
	const candidates = root.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6,p");
	for (const el of candidates) {
		const level = detectHeadingLevel(el, styleClassMap);
		if (!level) continue;
		const text = (el.textContent ?? "").replace(/\s+/g, " ").trim();
		if (!text) continue;
		nodes.push({ id: `docx-h-${nodes.length}`, level, text, element: el });
	}
	return nodes;
}

function syncBodyHeadingNumbers(headings: readonly DocxHeadingNode[], styleHost: HTMLElement, className = "docx"): void {
	if (headings.length === 0) return;
	const minLvl = headings.reduce((min, h) => Math.min(min, h.level), 6);
	const numbers = computeOutlineNumbers(headings.map((h) => ({ depth: Math.max(0, h.level - minLvl) })));
	const numClassRe = new RegExp(`\\b${className}-num-\\d+-\\d+\\b`);
	let applied = false;
	for (let i = 0; i < headings.length; i += 1) {
		const el = headings[i].element;
		if (!numClassRe.test(el.className)) continue;
		if (/^\d+(?:\.\d+)*(?:[\s.、):：-]|$)/.test(headings[i].text)) continue;
		el.setAttribute("data-docx-heading-num", `${numbers[i]} `);
		applied = true;
	}
	if (applied) {
		const styleEl = document.createElement("style");
		styleEl.textContent = `.${className}-wrapper p[data-docx-heading-num]::before { content: attr(data-docx-heading-num) !important; }`;
		styleHost.appendChild(styleEl);
	}
}

function sanitizeRenderedDocx(root: HTMLElement): void {
	root.querySelectorAll("a[href]").forEach((anchor) => {
		anchor.setAttribute("title", anchor.getAttribute("href") ?? "");
		anchor.removeAttribute("href");
		anchor.removeAttribute("target");
		anchor.removeAttribute("rel");
	});
	root.querySelectorAll("img").forEach((img) => {
		const src = img.getAttribute("src") ?? "";
		if (!/^(?:data:|blob:)/i.test(src)) img.removeAttribute("src");
		img.setAttribute("loading", "lazy");
		img.setAttribute("referrerpolicy", "no-referrer");
	});
}

function clearDomSearchHighlights(root: HTMLElement): void {
	const marks = root.querySelectorAll("mark[data-docx-search-hit='true']");
	for (const mark of marks) {
		const parent = mark.parentNode;
		if (!parent) continue;
		parent.replaceChild(document.createTextNode(mark.textContent ?? ""), mark);
		parent.normalize();
	}
}

function applyDomSearchHighlights(root: HTMLElement, query: string): HTMLElement[] {
	clearDomSearchHighlights(root);
	const needle = query.trim().toLowerCase();
	if (!needle) return [];

	const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
	const textNodes: Text[] = [];
	let current = walker.nextNode();
	while (current) {
		if (current instanceof Text && current.nodeValue && current.nodeValue.toLowerCase().includes(needle)) {
			textNodes.push(current);
		}
		current = walker.nextNode();
	}

	const hits: HTMLElement[] = [];
	for (const node of textNodes) {
		const text = node.nodeValue ?? "";
		const lower = text.toLowerCase();
		let cursor = 0;
		let idx = lower.indexOf(needle, cursor);
		if (idx < 0) continue;
		const frag = document.createDocumentFragment();
		while (idx >= 0) {
			if (idx > cursor) frag.appendChild(document.createTextNode(text.slice(cursor, idx)));
			const mark = document.createElement("mark");
			mark.setAttribute("data-docx-search-hit", "true");
			mark.style.backgroundColor = "rgba(250, 204, 21, 0.45)";
			mark.style.color = "inherit";
			mark.style.borderRadius = "2px";
			mark.textContent = text.slice(idx, idx + needle.length);
			frag.appendChild(mark);
			hits.push(mark);
			cursor = idx + needle.length;
			idx = lower.indexOf(needle, cursor);
		}
		if (cursor < text.length) frag.appendChild(document.createTextNode(text.slice(cursor)));
		node.parentNode?.replaceChild(frag, node);
	}
	return hits;
}

function countDomUserHighlights(root: HTMLElement): number {
	return root.querySelectorAll("mark[data-docx-user-highlight='true']").length;
}

function clearDomUserHighlights(root: HTMLElement): number {
	const marks = root.querySelectorAll("mark[data-docx-user-highlight='true']");
	for (const mark of marks) {
		const parent = mark.parentNode;
		if (!parent) continue;
		parent.replaceChild(document.createTextNode(mark.textContent ?? ""), mark);
		parent.normalize();
	}
	return 0;
}

function toggleDomUserHighlightSelection(root: HTMLElement): number {
	const sel = window.getSelection();
	if (!sel || sel.rangeCount === 0) return countDomUserHighlights(root);
	const range = sel.getRangeAt(0);
	if (!root.contains(range.commonAncestorContainer)) return countDomUserHighlights(root);

	// 若光标/选区命中已有用户高亮，则取消命中的高亮块
	const existingMarks = Array.from(root.querySelectorAll<HTMLElement>("mark[data-docx-user-highlight='true']"));
	const overlapping = existingMarks.filter((mark) => {
		try {
			return range.intersectsNode(mark);
		} catch {
			return false;
		}
	});
	if (overlapping.length > 0) {
		for (const mark of overlapping) {
			const parent = mark.parentNode;
			if (!parent) continue;
			parent.replaceChild(document.createTextNode(mark.textContent ?? ""), mark);
			parent.normalize();
		}
		sel.removeAllRanges();
		return countDomUserHighlights(root);
	}

	if (range.collapsed) return countDomUserHighlights(root);

	// 收集选区覆盖到的文本节点（避开已有的搜索/用户高亮节点内部重复嵌套）
	const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
	const segments: { node: Text; start: number; end: number }[] = [];
	let current = walker.nextNode();
	while (current) {
		if (current instanceof Text && current.nodeValue && current.nodeValue.length > 0 && range.intersectsNode(current)) {
			const start = current === range.startContainer ? range.startOffset : 0;
			const end = current === range.endContainer ? range.endOffset : current.nodeValue.length;
			if (end > start) segments.push({ node: current, start, end });
		}
		current = walker.nextNode();
	}

	for (const seg of segments) {
		const text = seg.node.nodeValue ?? "";
		const parent = seg.node.parentNode;
		if (!parent) continue;
		const frag = document.createDocumentFragment();
		if (seg.start > 0) frag.appendChild(document.createTextNode(text.slice(0, seg.start)));
		const mark = document.createElement("mark");
		mark.setAttribute("data-docx-user-highlight", "true");
		mark.style.backgroundColor = "rgba(163, 230, 53, 0.42)";
		mark.style.color = "inherit";
		mark.style.borderRadius = "2px";
		mark.textContent = text.slice(seg.start, seg.end);
		frag.appendChild(mark);
		if (seg.end < text.length) frag.appendChild(document.createTextNode(text.slice(seg.end)));
		parent.replaceChild(frag, seg.node);
	}
	sel.removeAllRanges();
	return countDomUserHighlights(root);
}

/**
 * 轻量级 Word（.docx）快速只读预览器：
 * - 基于 docx-preview 直接渲染 DOM，不加载编辑引擎，切换标签页零卡顿
 * - 内置带层级编号的大纲目录、Ctrl+F 文内搜索、阅读高亮与缩放
 * - 默认字体兜底微软雅黑
 */
export default function DocxReadonlyPreview(props: { bytes: Uint8Array; zoomPercent?: number; onZoomChange?: (nextZoom: number) => void; onUserHighlightCountChange?: (count: number) => void }) {
	const { zoomPercent = 100, onZoomChange, onUserHighlightCountChange } = props;
	const rawInstanceId = useId();
	const docxClassName = useMemo(() => `docx-${rawInstanceId.replace(/[^a-zA-Z0-9_-]/g, "")}`, [rawInstanceId]);
	const hostRef = useRef<HTMLDivElement>(null);
	const bodyRef = useRef<HTMLDivElement>(null);
	const styleRef = useRef<HTMLDivElement>(null);
	const outlineNavRef = useRef<HTMLElement>(null);
	const jumpGuardRef = useRef(createOutlineJumpGuard());
	const searchInputRef = useRef<HTMLInputElement>(null);
	const hitsRef = useRef<HTMLElement[]>([]);
	const zoomPercentRef = useRef(zoomPercent);
	zoomPercentRef.current = zoomPercent;
	const onZoomChangeRef = useRef(onZoomChange);
	onZoomChangeRef.current = onZoomChange;
	const onUserHighlightCountChangeRef = useRef(onUserHighlightCountChange);
	onUserHighlightCountChangeRef.current = onUserHighlightCountChange;

	const [rendering, setRendering] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [headings, setHeadings] = useState<DocxHeadingNode[]>([]);
	const [outlineOpen, setOutlineOpen] = useState(true);
	const [maxLevel, setMaxLevel] = useState<1 | 2 | 3 | 6>(6);
	const [activeHeadingIdx, setActiveHeadingIdx] = useState(0);

	const [searchOpen, setSearchOpen] = useState(false);
	const [searchQuery, setSearchQuery] = useState("");
	const [matchCount, setMatchCount] = useState(0);
	const [activeMatchIdx, setActiveMatchIdx] = useState(0);

	useEffect(() => {
		const body = bodyRef.current;
		const styleHost = styleRef.current;
		if (!body || !styleHost) return;
		let cancelled = false;
		setRendering(true);
		setError(null);
		setHeadings([]);
		hitsRef.current = [];
		body.innerHTML = "";
		styleHost.innerHTML = "";
		void (async () => {
			try {
				const doc = await renderAsync(props.bytes.slice(), body, styleHost, {
					className: docxClassName,
					inWrapper: true,
					breakPages: true,
					ignoreLastRenderedPageBreak: false,
					renderHeaders: true,
					renderFooters: true,
					renderFootnotes: false,
					renderEndnotes: false,
					renderComments: false,
					renderChanges: false,
					useBase64URL: false,
				});
				if (cancelled) {
					body.innerHTML = "";
					styleHost.innerHTML = "";
					return;
				}
				sanitizeRenderedDocx(body);
				const extracted = extractRenderedHeadings(body, buildHeadingStyleMapFromDoc(doc, docxClassName));
				syncBodyHeadingNumbers(extracted, styleHost, docxClassName);
				setHeadings(extracted);
				setActiveHeadingIdx(0);
				setRendering(false);
			} catch (e) {
				if (cancelled) return;
				setError(e instanceof Error ? e.message : String(e));
				setRendering(false);
			}
		})();
		return () => {
			cancelled = true;
			body.innerHTML = "";
			styleHost.innerHTML = "";
		};
	}, [props.bytes, docxClassName]);

	const openFindWithSelection = useCallback(() => {
		if (!hostRef.current?.isConnected || hostRef.current.closest(".hidden")) return false;
		const selected = window.getSelection()?.toString().trim();
		if (selected && !selected.includes("\n")) setSearchQuery(selected);
		setSearchOpen(true);
		requestAnimationFrame(() => {
			searchInputRef.current?.focus();
			searchInputRef.current?.select();
		});
		return true;
	}, []);

	useEffect(() => {
		const unregisterFind = registerEditorFindHandler(openFindWithSelection);
		const unregisterHighlight = registerEditorHighlightHandlers(
			{
				toggleSelection: () => {
					const body = bodyRef.current;
					if (!body) return 0;
					const count = toggleDomUserHighlightSelection(body);
					onUserHighlightCountChangeRef.current?.(count);
					return count;
				},
				clearAll: () => {
					const body = bodyRef.current;
					if (!body) return 0;
					const count = clearDomUserHighlights(body);
					onUserHighlightCountChangeRef.current?.(count);
					return count;
				},
			},
			() => Boolean(hostRef.current?.isConnected && !hostRef.current.closest(".hidden")),
		);
		return () => {
			unregisterFind();
			unregisterHighlight();
		};
	}, [openFindWithSelection]);

	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (!isEditorFindShortcut(event)) return;
			if (!hostRef.current?.isConnected || hostRef.current.closest(".hidden")) return;
			const target = event.target instanceof Element ? event.target : null;
			if (isEditableTarget(target) && !searchInputRef.current?.contains(target)) return;
			event.preventDefault();
			openFindWithSelection();
		};
		window.addEventListener("keydown", onKeyDown, true);
		return () => window.removeEventListener("keydown", onKeyDown, true);
	}, [openFindWithSelection]);

	useEffect(() => {
		const el = bodyRef.current;
		if (!el) return;
		const onWheel = (event: WheelEvent) => {
			if (!(event.ctrlKey || event.metaKey) || !onZoomChangeRef.current) return;
			event.preventDefault();
			event.stopPropagation();
			onZoomChangeRef.current(stepViewerZoom(zoomPercentRef.current, event.deltaY < 0 ? 1 : -1));
		};
		el.addEventListener("wheel", onWheel, { passive: false });
		return () => el.removeEventListener("wheel", onWheel);
	}, []);

	const focusMatch = useCallback((idx: number) => {
		const hits = hitsRef.current;
		if (hits.length === 0) return;
		const clamped = ((idx % hits.length) + hits.length) % hits.length;
		for (let i = 0; i < hits.length; i += 1) {
			hits[i].style.backgroundColor = i === clamped ? "rgba(249, 115, 22, 0.72)" : "rgba(250, 204, 21, 0.45)";
		}
		setActiveMatchIdx(clamped);
		hits[clamped]?.scrollIntoView({ block: "center", behavior: "smooth" });
	}, []);

	useEffect(() => {
		const body = bodyRef.current;
		if (!body || rendering) return;
		if (!searchOpen) {
			clearDomSearchHighlights(body);
			hitsRef.current = [];
			setMatchCount(0);
			setActiveMatchIdx(0);
			return;
		}
		const hits = applyDomSearchHighlights(body, searchQuery);
		hitsRef.current = hits;
		setMatchCount(hits.length);
		if (hits.length > 0) focusMatch(0);
		else setActiveMatchIdx(0);
	}, [searchOpen, searchQuery, rendering, focusMatch]);

	const minLevel = useMemo(() => (headings.length === 0 ? 1 : headings.reduce((m, item) => Math.min(m, item.level), 6)), [headings]);
	const numberedLabels = useMemo(() => buildNumberedOutlineLabels(headings.map((h) => ({ depth: Math.max(0, h.level - minLevel), heading: { text: h.text } }))), [headings, minLevel]);
	const indexedHeadings = useMemo(() => headings.map((item, index) => ({ ...item, index })), [headings]);
	const activeVisibleIdx = useMemo(() => findActiveVisibleHeadingIndex(indexedHeadings, activeHeadingIdx, maxLevel), [indexedHeadings, activeHeadingIdx, maxLevel]);
	const visibleHeadings = useMemo(() => indexedHeadings.map((item, idx) => ({ item, label: numberedLabels[idx] })).filter(({ item }) => maxLevel >= 6 || item.level <= maxLevel), [indexedHeadings, numberedLabels, maxLevel]);

	const hasOutline = headings.length > 0;
	useScrollActiveOutlineItem(outlineNavRef, activeVisibleIdx, outlineOpen && hasOutline, jumpGuardRef);

	useEffect(() => {
		const body = bodyRef.current;
		if (!body || rendering || headings.length === 0) return;
		let rafId: number | null = null;
		const sync = () => {
			rafId = null;
			if (jumpGuardRef.current.isJumping()) return;
			const bodyTop = body.getBoundingClientRect().top;
			const next = findActiveHeadingIndexByTop(headings.map((h) => h.element.getBoundingClientRect().top - bodyTop));
			if (next >= 0) setActiveHeadingIdx((current) => (current === next ? current : next));
		};
		const onScroll = () => {
			if (rafId !== null || jumpGuardRef.current.isJumping()) return;
			rafId = window.requestAnimationFrame(sync);
		};
		const unbindGuard = bindOutlineJumpGuardEvents(body, jumpGuardRef.current);
		sync();
		body.addEventListener("scroll", onScroll, { passive: true });
		return () => {
			unbindGuard();
			body.removeEventListener("scroll", onScroll);
			if (rafId !== null) window.cancelAnimationFrame(rafId);
		};
	}, [headings, rendering, zoomPercent]);

	return (
		<div
			ref={hostRef}
			className="relative flex h-full w-full overflow-hidden bg-muted/40"
			style={{ fontFamily: '"Microsoft YaHei", "微软雅黑", sans-serif' }}
			onClickCapture={(event) => {
				if ((event.target as HTMLElement).closest("a")) event.preventDefault();
			}}
		>
			<div ref={styleRef} hidden />
			<div className="relative min-w-0 flex-1 overflow-hidden">
				{/* scroll-ok: text —— docx-preview 渲染的单一文档正文，非列表无法虚拟化。 */}
				<div ref={bodyRef} className="h-full w-full overflow-auto" style={{ fontFamily: '"Microsoft YaHei", "微软雅黑", sans-serif', zoom: zoomPercent !== 100 ? `${zoomPercent}%` : undefined }} />
				{rendering && !error && (
					<div className="absolute inset-0 grid place-items-center bg-background/60">
						<span className="inline-flex items-center gap-2 text-caption text-muted-foreground">
							<Loader2 size={14} className="animate-pideck-spin" aria-hidden="true" />
							{t("common.loading")}
						</span>
					</div>
				)}
				{error && <div className="absolute inset-0 grid place-items-center p-6 text-center text-caption text-destructive">{t("editor.previewFailed", { error })}</div>}
				{searchOpen && (
					<div className="absolute top-3 right-4 z-20 flex items-center gap-1 rounded-md border border-border bg-bg-page/95 px-2 py-1 shadow-md backdrop-blur-xs">
						<input
							ref={searchInputRef}
							type="text"
							value={searchQuery}
							onChange={(event) => setSearchQuery(event.target.value)}
							onKeyDown={(event) => {
								if (event.key === "Enter") {
									event.preventDefault();
									focusMatch(activeMatchIdx + (event.shiftKey ? -1 : 1));
								} else if (event.key === "Escape") {
									event.preventDefault();
									setSearchOpen(false);
								}
							}}
							placeholder={t("editor.searchPlaceholder")}
							aria-label={t("editor.searchPlaceholder")}
							className="h-6 w-44 bg-transparent text-caption text-text-primary outline-none placeholder:text-muted-foreground"
						/>
						<span className="min-w-10 text-center text-micro tabular-nums text-muted-foreground">{matchCount > 0 ? `${activeMatchIdx + 1}/${matchCount}` : searchQuery.trim() ? "0/0" : ""}</span>
						<Button type="button" variant="ghost" size="icon-sm" className="size-6" disabled={matchCount === 0} title={t("editor.searchPrev")} onClick={() => focusMatch(activeMatchIdx - 1)}>
							<ChevronUp size={13} />
						</Button>
						<Button type="button" variant="ghost" size="icon-sm" className="size-6" disabled={matchCount === 0} title={t("editor.searchNext")} onClick={() => focusMatch(activeMatchIdx + 1)}>
							<ChevronDown size={13} />
						</Button>
						<Button type="button" variant="ghost" size="icon-sm" className="size-6" title={t("common.close")} onClick={() => setSearchOpen(false)}>
							<X size={13} />
						</Button>
					</div>
				)}
				{hasOutline && !outlineOpen && !searchOpen && (
					<Button type="button" variant="outline" size="icon-sm" className="absolute top-3 right-4 z-10 size-7 bg-bg-page/90 shadow-xs backdrop-blur-xs" title={t("editor.outlineShow")} onClick={() => setOutlineOpen(true)}>
						<ListTree size={14} />
					</Button>
				)}
			</div>

			{hasOutline && outlineOpen && (
				<aside className="flex h-full w-60 shrink-0 flex-col border-l border-border-subtle bg-bg-page-raised/60">
					<div className="flex h-9 shrink-0 items-center justify-between border-b border-border/50 px-3">
						<span className="flex items-center gap-1.5 text-caption font-medium text-text-secondary">
							<ListTree size={13} />
							{t("editor.outline")}
						</span>
						<Button type="button" variant="ghost" size="icon-sm" className="size-6" title={t("editor.outlineHide")} onClick={() => setOutlineOpen(false)}>
							<PanelRightClose size={13} />
						</Button>
					</div>
					<div className="flex shrink-0 items-center gap-1 border-b border-border/40 px-2 py-1.5">
						{OUTLINE_LEVELS.map((option) => (
							<button
								key={option.maxLevel}
								type="button"
								onClick={() => setMaxLevel(option.maxLevel)}
								className={cn("flex-1 rounded-sm px-1.5 py-0.5 text-center text-micro transition-colors", maxLevel === option.maxLevel ? "bg-bg-active font-medium text-text-primary" : "text-muted-foreground hover:bg-bg-hover hover:text-text-primary")}
							>
								{option.label === "all" ? t("editor.outlineAll") : option.label}
							</button>
						))}
					</div>
					{/* scroll-ok: bounded —— 单篇 Word 文档的大纲标题列表，条目数随文档结构自然有界。 */}
					<nav ref={outlineNavRef} className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
						{visibleHeadings.length === 0 ? (
							<p className="px-2 py-3 text-center text-caption text-muted-foreground">{t("editor.outlineEmptyAtLevel")}</p>
						) : (
							<ul className="m-0 flex list-none flex-col gap-0.5 p-0">
								{visibleHeadings.map(({ item, label }) => {
									const active = item.index === activeVisibleIdx;
									return (
										<li key={item.id}>
											<button
												type="button"
												title={label}
												data-outline-active={active ? "true" : undefined}
												onClick={() => {
													jumpGuardRef.current.beginJump();
													setActiveHeadingIdx(item.index);
													item.element.scrollIntoView({ behavior: "smooth", block: "start" });
												}}
												style={{ paddingLeft: `${8 + Math.max(0, item.level - minLevel) * 12}px` }}
												className={cn("w-full truncate rounded-sm py-1 pr-2 text-left text-caption leading-snug transition-colors", active ? "bg-bg-active font-medium text-text-primary" : "text-muted-foreground hover:bg-bg-hover hover:text-text-primary")}
											>
												{label}
											</button>
										</li>
									);
								})}
							</ul>
						)}
					</nav>
				</aside>
			)}
		</div>
	);
}
