import {
	calloutPreviewPlugin,
	codeBlockPreviewPlugin,
	codeMirrorLocationCue,
	codeMirrorSearchPlugin,
	findCodeMirrorSearchMatches,
	foldTogglePlugin,
	footnotePreviewPlugin,
	formattingPlugin,
	frontmatterPreviewPlugin,
	horizontalRulePlugin,
	imagePreviewPlugin,
	insertionsPlugin,
	linksPlugin,
	liveMarkdown,
	markdownEditingPlugin,
	markdownShortcutsPlugin,
	mathPreviewPlugin,
	rawHtmlPreviewPlugin,
	readCodeMirrorHeadingAnchors,
	replaceCodeMirrorMarkdown,
	scrollCodeMirrorSearchMatchIntoView,
	tableFragmentMergePlugin,
	tablePreviewPlugin,
	updateCodeMirrorSearchDecorations,
	validateLinkTarget,
} from "@markra/editor/codemirror";
import { MarkraEditorProvider, markraEditorReactBridge } from "@markra/editor-react";
import { createMarkdownImageSrcResolver } from "@markra/markdown";
import { Compartment, EditorState, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView } from "@codemirror/view";
import { minimalSetup } from "codemirror";
import { ChevronDown, ChevronUp, ListTree, PanelRightClose, X } from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import "../../../../../vendor/markra/editor/src/markraEditor.css";
import "../../styles/markra-theme.css";
import { t } from "../../i18n";
import { cn } from "../../lib/utils";
import { registerEditorFindHandler } from "../../utils/editorFindBridge";
import { registerEditorHighlightHandlers } from "../../utils/editorHighlightBridge";
import { isEditorFindShortcut } from "../../utils/editorFindShortcut";
import { isEditableTarget } from "../../utils/fileSearchTrigger";
import { Button } from "../ui-shadcn/button";
import { extractMarkdownHeadings, filterHeadingsByMaxLevel, findActiveVisibleHeadingIndex } from "./preview/markdownOutline";
import { bindOutlineJumpGuardEvents, createOutlineJumpGuard, findActiveHeadingIndexByTop, useScrollActiveOutlineItem } from "./preview/outlineScrollSync";
import { stepViewerZoom } from "./preview/fileViewerZoom";

const toggleUserHighlightEffect = StateEffect.define<{ from: number; to: number }>();
const clearUserHighlightsEffect = StateEffect.define<void>();

const userHighlightField = StateField.define<DecorationSet>({
	create: () => Decoration.none,
	update(decorations, tr) {
		let next = decorations.map(tr.changes);
		for (const effect of tr.effects) {
			if (effect.is(clearUserHighlightsEffect)) {
				next = Decoration.none;
			} else if (effect.is(toggleUserHighlightEffect)) {
				const { from, to } = effect.value;
				let removed = false;
				next.between(from, to, (dFrom, dTo) => {
					if (from === to ? dFrom <= from && from <= dTo : dFrom < to && dTo > from) removed = true;
				});
				if (removed) {
					next = next.update({ filter: (dFrom, dTo) => !(from === to ? dFrom <= from && from <= dTo : dFrom < to && dTo > from) });
				} else if (from < to) {
					next = next.update({ add: [Decoration.mark({ class: "cm-pideck-user-highlight" }).range(from, to)] });
				}
			}
		}
		return next;
	},
	provide: (field) => EditorView.decorations.from(field),
});

function countUserHighlights(view: EditorView): number {
	const field = view.state.field(userHighlightField, false);
	if (!field) return 0;
	let count = 0;
	const iter = field.iter();
	while (iter.value) {
		count++;
		iter.next();
	}
	return count;
}

/**
 * 读取当前选中的单行查找词。
 * Markra 只读模式（contenteditable=false）及实时预览组件（代码块/表格/callout 等）内，
 * CodeMirror 的 state.selection.main 常为空，需优先读取落在编辑器容器内的浏览器 DOM 选区。
 */
function readSelectedSearchText(view: EditorView | null, container: HTMLElement | null): string {
	const domSelection = window.getSelection();
	if (domSelection && !domSelection.isCollapsed && container) {
		const { anchorNode, focusNode } = domSelection;
		if ((anchorNode && container.contains(anchorNode)) || (focusNode && container.contains(focusNode))) {
			const text = domSelection.toString().trim().split(/\r?\n/)[0]?.trim() ?? "";
			if (text) return text;
		}
	}
	if (view) {
		const main = view.state.selection.main;
		if (main.from < main.to) {
			const text = view.state.sliceDoc(main.from, main.to).trim().split(/\r?\n/)[0]?.trim() ?? "";
			if (text) return text;
		}
	}
	return "";
}

const OUTLINE_LEVELS: readonly { maxLevel: 1 | 2 | 3 | 6; label: string }[] = [
	{ maxLevel: 1, label: "H1" },
	{ maxLevel: 2, label: "H2" },
	{ maxLevel: 3, label: "H3" },
	{ maxLevel: 6, label: "all" },
];

export type MarkraMarkdownEditorProps = {
	value: string;
	filePath: string;
	readOnly?: boolean;
	theme?: "light" | "dark";
	zoomPercent?: number;
	onZoomChange?: (nextZoom: number) => void;
	onChange?: (value: string) => void;
	onOpenExternal: (url: string) => void;
	searchOpen?: boolean;
	onSearchOpenChange?: (open: boolean) => void;
	onUserHighlightCountChange?: (count: number) => void;
};

export const MarkraMarkdownEditor = memo(function MarkraMarkdownEditor(props: MarkraMarkdownEditorProps) {
	const { value, filePath, readOnly = false, theme = "dark", zoomPercent = 100, onZoomChange, onChange, onOpenExternal, searchOpen = false, onSearchOpenChange, onUserHighlightCountChange } = props;
	const hostRef = useRef<HTMLDivElement | null>(null);
	const paperRef = useRef<HTMLDivElement | null>(null);
	const outlineNavRef = useRef<HTMLElement | null>(null);
	const jumpGuardRef = useRef(createOutlineJumpGuard());
	const viewRef = useRef<EditorView | null>(null);
	const [mountedView, setMountedView] = useState<EditorView | null>(null);
	const editableCompartment = useMemo(() => new Compartment(), []);
	const suppressOnChangeRef = useRef(false);
	const onChangeRef = useRef(onChange);
	onChangeRef.current = onChange;
	const onOpenExternalRef = useRef(onOpenExternal);
	onOpenExternalRef.current = onOpenExternal;
	const zoomPercentRef = useRef(zoomPercent);
	zoomPercentRef.current = zoomPercent;
	const onZoomChangeRef = useRef(onZoomChange);
	onZoomChangeRef.current = onZoomChange;
	const onSearchOpenChangeRef = useRef(onSearchOpenChange);
	onSearchOpenChangeRef.current = onSearchOpenChange;
	const onUserHighlightCountChangeRef = useRef(onUserHighlightCountChange);
	onUserHighlightCountChangeRef.current = onUserHighlightCountChange;

	const [outlineOpen, setOutlineOpen] = useState(true);
	const [maxLevel, setMaxLevel] = useState<1 | 2 | 3 | 6>(6);
	const [activeHeadingIdx, setActiveHeadingIdx] = useState(0);

	const searchInputRef = useRef<HTMLInputElement | null>(null);
	const [searchQuery, setSearchQuery] = useState("");
	const [matchCount, setMatchCount] = useState(0);
	const [activeMatchIdx, setActiveMatchIdx] = useState(0);
	const matchesRef = useRef<Array<{ from: number; to: number }>>([]);

	const headings = useMemo(() => extractMarkdownHeadings(value), [value]);
	const visibleHeadings = useMemo(() => filterHeadingsByMaxLevel(headings, maxLevel), [headings, maxLevel]);
	const activeVisibleIdx = useMemo(() => findActiveVisibleHeadingIndex(headings, activeHeadingIdx, maxLevel), [headings, activeHeadingIdx, maxLevel]);
	const minLevel = useMemo(() => (visibleHeadings.length === 0 ? 1 : visibleHeadings.reduce((min, item) => Math.min(min, item.level), 6)), [visibleHeadings]);

	const resolveImageSrc = useMemo(() => createMarkdownImageSrcResolver(filePath, { convertFileSrc: (localPath) => `pideck-file://local?path=${encodeURIComponent(localPath)}` }), [filePath]);
	const resolveImageSrcRef = useRef(resolveImageSrc);
	resolveImageSrcRef.current = resolveImageSrc;
	const filePathRef = useRef(filePath);
	filePathRef.current = filePath;

	const runSearch = useCallback((query: string, targetIdx = 0) => {
		const view = viewRef.current;
		if (!view) return;
		const matches = query.trim() ? findCodeMirrorSearchMatches(view.state, query) : [];
		matchesRef.current = matches;
		setMatchCount(matches.length);
		if (matches.length === 0) {
			setActiveMatchIdx(0);
			updateCodeMirrorSearchDecorations(view, [], -1);
			return;
		}
		const clamped = ((targetIdx % matches.length) + matches.length) % matches.length;
		setActiveMatchIdx(clamped);
		updateCodeMirrorSearchDecorations(view, matches, clamped);
		scrollCodeMirrorSearchMatchIntoView(view, matches[clamped]);
	}, []);

	/** 打开查找框并自动带入当前选中文本（修复 Markra 只读态与实时预览组件内选中后 Ctrl+F 为空的问题）。 */
	const openFindWithSelection = useCallback(() => {
		if (!paperRef.current?.isConnected || paperRef.current.closest(".hidden")) return false;
		const searchInputFocused = Boolean(searchInputRef.current && document.activeElement === searchInputRef.current);
		if (!searchInputFocused) {
			const selected = readSelectedSearchText(viewRef.current, paperRef.current);
			if (selected) {
				setSearchQuery(selected);
				runSearch(selected, 0);
			}
		}
		onSearchOpenChangeRef.current?.(true);
		window.requestAnimationFrame(() => {
			searchInputRef.current?.focus();
			searchInputRef.current?.select();
		});
		return true;
	}, [runSearch]);

	useEffect(() => {
		const unregisterFind = registerEditorFindHandler(() => openFindWithSelection());
		const unregisterHighlight = registerEditorHighlightHandlers(
			{
				toggleSelection: () => {
					const view = viewRef.current;
					if (!view) return 0;
					const main = view.state.selection.main;
					view.dispatch({ effects: toggleUserHighlightEffect.of({ from: main.from, to: main.to }) });
					const count = countUserHighlights(view);
					onUserHighlightCountChangeRef.current?.(count);
					return count;
				},
				clearAll: () => {
					const view = viewRef.current;
					if (!view) return 0;
					view.dispatch({ effects: clearUserHighlightsEffect.of() });
					onUserHighlightCountChangeRef.current?.(0);
					return 0;
				},
			},
			() => Boolean(paperRef.current?.isConnected && !paperRef.current.closest(".hidden")),
		);
		return () => {
			unregisterFind();
			unregisterHighlight();
		};
	}, [openFindWithSelection]);

	useEffect(() => {
		if (!hostRef.current) return;
		const view = new EditorView({
			parent: hostRef.current,
			state: EditorState.create({
				doc: value,
				extensions: [
					minimalSetup,
					EditorView.lineWrapping,
					liveMarkdown({
						highlight: true,
						resolveLinkTarget: ({ source }: { source: string }) => validateLinkTarget(source),
						plugins: [
							calloutPreviewPlugin({ enabled: true }),
							codeBlockPreviewPlugin(),
							footnotePreviewPlugin(),
							foldTogglePlugin(),
							formattingPlugin({ keybindings: false }),
							frontmatterPreviewPlugin(),
							horizontalRulePlugin(),
							imagePreviewPlugin({ resolveSource: ({ source }: { source: string }) => resolveImageSrcRef.current(source) ?? null }),
							insertionsPlugin(),
							linksPlugin({
								open: ({ target }: { source: string; target: string }) => onOpenExternalRef.current(target),
								resolveTarget: ({ source }: { source: string }) => validateLinkTarget(source),
							}),
							markdownEditingPlugin(),
							markdownShortcutsPlugin(),
							mathPreviewPlugin(),
							rawHtmlPreviewPlugin(),
							tablePreviewPlugin(),
							tableFragmentMergePlugin(),
						],
					}),
					markraEditorReactBridge,
					codeMirrorSearchPlugin(),
					codeMirrorLocationCue(),
					userHighlightField,
					editableCompartment.of([EditorView.editable.of(!readOnly), EditorState.readOnly.of(readOnly)]),
					EditorView.updateListener.of((update) => {
						if (update.docChanged && !suppressOnChangeRef.current) {
							onChangeRef.current?.(update.state.doc.toString());
						}
					}),
				],
			}),
		});
		viewRef.current = view;
		setMountedView(view);
		return () => {
			view.destroy();
			viewRef.current = null;
			setMountedView(null);
		};
	}, [filePath]);

	useEffect(() => {
		const view = viewRef.current;
		if (!view) return;
		view.dispatch({ effects: editableCompartment.reconfigure([EditorView.editable.of(!readOnly), EditorState.readOnly.of(readOnly)]) });
	}, [readOnly, editableCompartment]);

	useEffect(() => {
		const view = viewRef.current;
		if (!view || view.state.doc.toString() === value) return;
		suppressOnChangeRef.current = true;
		try {
			replaceCodeMirrorMarkdown(view, value, { addToHistory: false });
		} finally {
			suppressOnChangeRef.current = false;
		}
	}, [value]);

	useEffect(() => {
		if (!searchOpen) {
			const view = viewRef.current;
			if (view) updateCodeMirrorSearchDecorations(view, [], -1);
			matchesRef.current = [];
			setMatchCount(0);
			setActiveMatchIdx(0);
			return;
		}
		openFindWithSelection();
	}, [searchOpen, openFindWithSelection]);

	useEffect(() => {
		if (searchOpen) runSearch(searchQuery, 0);
	}, [searchQuery, searchOpen, value, runSearch]);

	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (!isEditorFindShortcut(event)) return;
			if (!paperRef.current?.isConnected || paperRef.current.closest(".hidden")) return;
			const target = event.target instanceof Element ? event.target : null;
			if (target?.closest(".monaco-editor")) return;
			if (isEditableTarget(target) && !paperRef.current?.contains(target) && !searchInputRef.current?.contains(target)) return;
			event.preventDefault();
			openFindWithSelection();
		};
		window.addEventListener("keydown", onKeyDown, true);
		return () => window.removeEventListener("keydown", onKeyDown, true);
	}, [openFindWithSelection]);

	useEffect(() => {
		const el = paperRef.current;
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

	const jumpToHeading = (headingIndex: number) => {
		const view = viewRef.current;
		if (!view) return;
		jumpGuardRef.current.beginJump();
		setActiveHeadingIdx(headingIndex);
		const anchors = readCodeMirrorHeadingAnchors(view.state);
		const target = anchors[headingIndex];
		if (!target) return;
		view.dispatch({ selection: { anchor: target.from }, effects: EditorView.scrollIntoView(target.from, { y: "start", yMargin: 24 }) });
		view.focus();
	};

	const hasOutline = headings.length > 0;
	useScrollActiveOutlineItem(outlineNavRef, activeVisibleIdx, outlineOpen && hasOutline, jumpGuardRef);

	useEffect(() => {
		const paper = paperRef.current;
		const view = mountedView;
		if (!paper || !view || headings.length === 0) return;
		let rafId: number | null = null;
		const sync = () => {
			rafId = null;
			if (jumpGuardRef.current.isJumping()) return;
			const anchors = readCodeMirrorHeadingAnchors(view.state);
			if (anchors.length === 0) return;
			const paperTop = paper.getBoundingClientRect().top;
			const docTop = view.documentTop;
			const count = Math.min(anchors.length, headings.length);
			const tops: number[] = [];
			for (let i = 0; i < count; i += 1) {
				tops.push(docTop + view.lineBlockAt(anchors[i].from).top - paperTop);
			}
			const next = findActiveHeadingIndexByTop(tops);
			if (next >= 0) setActiveHeadingIdx((current) => (current === next ? current : next));
		};
		const onScroll = () => {
			if (rafId !== null || jumpGuardRef.current.isJumping()) return;
			rafId = window.requestAnimationFrame(sync);
		};
		const unbindGuard = bindOutlineJumpGuardEvents(paper, jumpGuardRef.current);
		sync();
		paper.addEventListener("scroll", onScroll, { passive: true });
		return () => {
			unbindGuard();
			paper.removeEventListener("scroll", onScroll);
			if (rafId !== null) window.cancelAnimationFrame(rafId);
		};
	}, [mountedView, headings]);

	const bodyFontSizePx = Math.round((16 * zoomPercent) / 100);

	return (
		<MarkraEditorProvider view={mountedView}>
			<div className="relative flex h-full min-h-0 w-full overflow-hidden">
				<div ref={paperRef} data-theme={theme} style={{ "--editor-body-font-size": `${bodyFontSizePx}px` } as React.CSSProperties} className="markdown-paper paper-scroll min-w-0 flex-1">
					<div ref={hostRef} className="min-h-full" />
				</div>

				{searchOpen && (
					<div className={cn("absolute top-3 z-20 flex items-center gap-1 rounded-md border border-border bg-bg-page/95 px-2 py-1 shadow-md backdrop-blur-xs", hasOutline && outlineOpen ? "right-60" : "right-4")} data-testid="markra-search-bar">
						<input
							ref={searchInputRef}
							type="text"
							value={searchQuery}
							onChange={(event) => setSearchQuery(event.target.value)}
							onKeyDown={(event) => {
								if (event.key === "Enter") {
									event.preventDefault();
									runSearch(searchQuery, activeMatchIdx + (event.shiftKey ? -1 : 1));
								} else if (event.key === "Escape") {
									event.preventDefault();
									onSearchOpenChange?.(false);
									viewRef.current?.focus();
								}
							}}
							placeholder={t("editor.searchPlaceholder")}
							aria-label={t("editor.searchPlaceholder")}
							className="h-6 w-44 bg-transparent text-caption text-text-primary outline-none placeholder:text-muted-foreground"
						/>
						<span className="min-w-10 text-center text-micro tabular-nums text-muted-foreground">{matchCount > 0 ? `${activeMatchIdx + 1}/${matchCount}` : searchQuery.trim() ? "0/0" : ""}</span>
						<Button type="button" variant="ghost" size="icon-sm" className="size-6" disabled={matchCount === 0} title={t("editor.searchPrev")} onClick={() => runSearch(searchQuery, activeMatchIdx - 1)}>
							<ChevronUp size={13} />
						</Button>
						<Button type="button" variant="ghost" size="icon-sm" className="size-6" disabled={matchCount === 0} title={t("editor.searchNext")} onClick={() => runSearch(searchQuery, activeMatchIdx + 1)}>
							<ChevronDown size={13} />
						</Button>
						<Button type="button" variant="ghost" size="icon-sm" className="size-6" title={t("common.close")} onClick={() => onSearchOpenChange?.(false)}>
							<X size={13} />
						</Button>
					</div>
				)}

				{hasOutline && !outlineOpen && (
					<Button type="button" variant="outline" size="icon-sm" className="absolute top-3 right-4 z-10 size-7 bg-bg-page/90 shadow-xs backdrop-blur-xs" title={t("editor.outlineShow")} onClick={() => setOutlineOpen(true)}>
						<ListTree size={14} />
					</Button>
				)}

				{hasOutline && outlineOpen && (
					<aside className="flex h-full w-56 shrink-0 flex-col border-l border-border-subtle bg-bg-page-raised/60">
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
						{/* scroll-ok: bounded —— 单篇 Markdown 文档的大纲标题列表，条目数随文档结构自然有界。 */}
						<nav ref={outlineNavRef} className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
							{visibleHeadings.length === 0 ? (
								<p className="px-2 py-3 text-center text-caption text-muted-foreground">{t("editor.outlineEmptyAtLevel")}</p>
							) : (
								<ul className="m-0 flex list-none flex-col gap-0.5 p-0">
									{visibleHeadings.map((item) => (
										<li key={item.id}>
											<button
												type="button"
												title={item.text}
												data-outline-active={item.index === activeVisibleIdx ? "true" : undefined}
												onClick={() => jumpToHeading(item.index)}
												style={{ paddingLeft: `${8 + Math.max(0, item.level - minLevel) * 12}px` }}
												className={cn("w-full truncate rounded-sm py-1 pr-2 text-left text-caption leading-snug transition-colors", item.index === activeVisibleIdx ? "bg-bg-active font-medium text-text-primary" : "text-muted-foreground hover:bg-bg-hover hover:text-text-primary")}
											>
												{item.text}
											</button>
										</li>
									))}
								</ul>
							)}
						</nav>
					</aside>
				)}
			</div>
		</MarkraEditorProvider>
	);
});
