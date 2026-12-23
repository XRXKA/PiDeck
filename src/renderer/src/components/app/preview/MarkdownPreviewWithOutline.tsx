import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronUp, ListTree, PanelRightClose, X } from "lucide-react";
import rehypeKatex from "rehype-katex";
import { cn } from "../../../lib/utils";
import { t } from "../../../i18n";
import { remarkGfmNoSingleTilde, remarkRecoverBoldAutolinks } from "../../../utils/markdownPlugins";
import { isEditorFindShortcut } from "../../../utils/editorFindShortcut";
import { isEditableTarget } from "../../../utils/fileSearchTrigger";
import { Button } from "../../ui-shadcn/button";
import { FileLinkBaseProvider } from "../../session/FileLinkBase";
import { defaultUrlTransform } from "../../session/MarkdownLinkCore";
import { UNTRUSTED_MARKDOWN_REHYPE_PLUGINS } from "../../session/markdownSanitize";
import { MarkdownStream } from "../../session/MarkdownStream";
import { extractMarkdownHeadings, filterHeadingsByMaxLevel, findActiveVisibleHeadingIndex } from "./markdownOutline";
import { bindOutlineJumpGuardEvents, createOutlineJumpGuard, findActiveHeadingIndexByTop, useScrollActiveOutlineItem } from "./outlineScrollSync";
import { applySearchHighlights, clearSearchHighlights, clearUserHighlights, countUserHighlights, setActiveSearchMatch, toggleSelectionHighlight } from "./markdownSearchHighlight";
import { stepViewerZoom } from "./fileViewerZoom";

// md 预览的插件列表必须提为模块级常量，避免每次重渲染生成新引用导致 MarkdownStream 重解析。
const FILE_PREVIEW_REMARK_PLUGINS = [remarkGfmNoSingleTilde, remarkRecoverBoldAutolinks];
const FILE_PREVIEW_REHYPE_PLUGINS = [...UNTRUSTED_MARKDOWN_REHYPE_PLUGINS, rehypeKatex];

export type MarkdownPreviewWithOutlineProps = {
	content: string;
	onOpenExternal: (url: string) => void;
	baseDir?: string;
	projectId?: string;
	projectRoot?: string;
	remoteRoot?: string;
	sessionId?: string;
	zoomPercent?: number;
	onZoomChange?: (nextZoom: number) => void;
	searchOpen?: boolean;
	onSearchOpenChange?: (open: boolean) => void;
	highlightTriggerNonce?: number;
	clearHighlightsNonce?: number;
	onUserHighlightCountChange?: (count: number) => void;
};

const OUTLINE_LEVEL_OPTIONS: readonly { maxLevel: 1 | 2 | 3 | 6; label: string }[] = [
	{ maxLevel: 1, label: "H1" },
	{ maxLevel: 2, label: "H2" },
	{ maxLevel: 3, label: "H3" },
	{ maxLevel: 6, label: "all" },
];

/**
 * 带可折叠侧边目录（TOC）的 Markdown 预览器：
 * - 正文沿用 .markdown-body.markdown-preview-chrome 排版；
 * - 有标题时在右侧展示层级目录，支持按 H1/H2/H3/全部 分级收起、点击跳转与滚动同步高亮；
 * - 目录可一键折叠/展开，无标题的短文档不占额外空间。
 */
export function MarkdownPreviewWithOutline(props: MarkdownPreviewWithOutlineProps) {
	const headings = useMemo(() => extractMarkdownHeadings(props.content), [props.content]);
	const [outlineOpen, setOutlineOpen] = useState(true);
	const [maxLevel, setMaxLevel] = useState<1 | 2 | 3 | 6>(6);
	const [activeIndex, setActiveIndex] = useState(0);
	const scrollContainerRef = useRef<HTMLDivElement | null>(null);
	const outlineNavRef = useRef<HTMLElement | null>(null);
	const jumpGuardRef = useRef(createOutlineJumpGuard());
	const searchInputRef = useRef<HTMLInputElement | null>(null);
	const searchMatchesRef = useRef<HTMLElement[]>([]);
	const rafRef = useRef<number | null>(null);
	const [searchQuery, setSearchQuery] = useState("");
	const [matchCount, setMatchCount] = useState(0);
	const [activeMatchIndex, setActiveMatchIndex] = useState(0);
	const searchOpen = props.searchOpen ?? false;
	const zoomPercent = props.zoomPercent ?? 100;
	const zoomPercentRef = useRef(zoomPercent);
	zoomPercentRef.current = zoomPercent;
	const onZoomChangeRef = useRef(props.onZoomChange);
	onZoomChangeRef.current = props.onZoomChange;

	useEffect(() => {
		const container = scrollContainerRef.current;
		if (!container) return;
		const onWheel = (event: WheelEvent) => {
			if (!(event.ctrlKey || event.metaKey) || !onZoomChangeRef.current) return;
			event.preventDefault();
			event.stopPropagation();
			onZoomChangeRef.current(stepViewerZoom(zoomPercentRef.current, event.deltaY < 0 ? 1 : -1));
		};
		container.addEventListener("wheel", onWheel, { passive: false });
		return () => container.removeEventListener("wheel", onWheel);
	}, []);

	const visibleHeadings = useMemo(() => filterHeadingsByMaxLevel(headings, maxLevel), [headings, maxLevel]);
	const activeVisibleIndex = useMemo(() => findActiveVisibleHeadingIndex(headings, activeIndex, maxLevel), [headings, activeIndex, maxLevel]);

	const minLevel = useMemo(() => {
		if (visibleHeadings.length === 0) return 1;
		return visibleHeadings.reduce((min, item) => Math.min(min, item.level), 6);
	}, [visibleHeadings]);

	const getRenderedHeadingElements = useCallback((): HTMLElement[] => {
		const container = scrollContainerRef.current;
		if (!container) return [];
		return Array.from(container.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6"));
	}, []);

	const syncActiveHeading = useCallback(() => {
		if (jumpGuardRef.current.isJumping()) return;
		const container = scrollContainerRef.current;
		if (!container || headings.length === 0) return;
		const elements = getRenderedHeadingElements();
		if (elements.length === 0) return;

		const containerTop = container.getBoundingClientRect().top;
		const count = Math.min(elements.length, headings.length);
		const tops: number[] = [];
		for (let i = 0; i < count; i++) tops.push(elements[i].getBoundingClientRect().top - containerTop);
		const current = findActiveHeadingIndexByTop(tops);
		if (current >= 0) setActiveIndex((prev) => (prev === current ? prev : current));
	}, [getRenderedHeadingElements, headings.length]);

	const handleScroll = useCallback(() => {
		if (rafRef.current !== null || jumpGuardRef.current.isJumping()) return;
		rafRef.current = window.requestAnimationFrame(() => {
			rafRef.current = null;
			syncActiveHeading();
		});
	}, [syncActiveHeading]);

	useEffect(() => {
		const container = scrollContainerRef.current;
		if (!container) return;
		return bindOutlineJumpGuardEvents(container, jumpGuardRef.current);
	}, []);

	useEffect(() => {
		setActiveIndex(0);
		setSearchQuery("");
		setMatchCount(0);
		setActiveMatchIndex(0);
		searchMatchesRef.current = [];
		const container = scrollContainerRef.current;
		if (container) {
			clearSearchHighlights(container);
			clearUserHighlights(container);
			props.onUserHighlightCountChange?.(0);
		}
		return () => {
			if (rafRef.current !== null) {
				window.cancelAnimationFrame(rafRef.current);
				rafRef.current = null;
			}
		};
	}, [props.content]);

	useEffect(() => {
		const container = scrollContainerRef.current;
		if (!container) return;
		if (!searchOpen) {
			clearSearchHighlights(container);
			searchMatchesRef.current = [];
			setMatchCount(0);
			setActiveMatchIndex(0);
			return;
		}
		searchInputRef.current?.focus();
		searchInputRef.current?.select();
	}, [searchOpen]);

	useEffect(() => {
		const container = scrollContainerRef.current;
		if (!container || !searchOpen) return;
		const matches = applySearchHighlights(container, searchQuery);
		searchMatchesRef.current = matches;
		setMatchCount(matches.length);
		const nextIndex = matches.length > 0 ? 0 : -1;
		setActiveMatchIndex(nextIndex);
		if (nextIndex >= 0) setActiveSearchMatch(matches, nextIndex);
	}, [searchQuery, searchOpen, props.content]);

	const stepSearchMatch = useCallback((delta: number) => {
		const matches = searchMatchesRef.current;
		if (matches.length === 0) return;
		setActiveMatchIndex((current) => {
			const base = current < 0 ? 0 : current;
			const next = (base + delta + matches.length) % matches.length;
			setActiveSearchMatch(matches, next);
			return next;
		});
	}, []);

	useEffect(() => {
		if (!props.highlightTriggerNonce) return;
		const container = scrollContainerRef.current;
		if (!container) return;
		const count = toggleSelectionHighlight(container);
		props.onUserHighlightCountChange?.(count);
	}, [props.highlightTriggerNonce]);

	useEffect(() => {
		if (!props.clearHighlightsNonce) return;
		const container = scrollContainerRef.current;
		if (!container) return;
		clearUserHighlights(container);
		props.onUserHighlightCountChange?.(countUserHighlights(container));
	}, [props.clearHighlightsNonce]);

	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (!isEditorFindShortcut(event)) return;
			const target = event.target instanceof Element ? event.target : null;
			if (target?.closest(".cm-editor")) return;
			if (isEditableTarget(target) && !searchInputRef.current?.contains(target)) return;
			event.preventDefault();
			props.onSearchOpenChange?.(true);
			window.requestAnimationFrame(() => {
				searchInputRef.current?.focus();
				searchInputRef.current?.select();
			});
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [props.onSearchOpenChange]);

	const jumpToHeading = useCallback(
		(index: number) => {
			const elements = getRenderedHeadingElements();
			const target = elements[index];
			if (!target) return;
			jumpGuardRef.current.beginJump();
			setActiveIndex(index);
			target.scrollIntoView({ behavior: "smooth", block: "start" });
		},
		[getRenderedHeadingElements],
	);

	const hasOutline = headings.length > 0;
	useScrollActiveOutlineItem(outlineNavRef, activeVisibleIndex, outlineOpen && hasOutline, jumpGuardRef);

	return (
		<div className="relative flex h-full min-h-0 w-full overflow-hidden">
			{/* scroll-ok: text —— 单一 Markdown 文档正文，非列表无法虚拟化。 */}
			<div ref={scrollContainerRef} onScroll={handleScroll} style={zoomPercent !== 100 ? { fontSize: `${zoomPercent}%` } : undefined} className="markdown-body markdown-preview-chrome h-full min-w-0 flex-1 overflow-y-auto px-6 py-6 text-body text-text-primary font-sans">
				<FileLinkBaseProvider baseDir={props.baseDir} projectId={props.projectId} projectRoot={props.projectRoot} remoteRoot={props.remoteRoot} sessionId={props.sessionId}>
					<MarkdownStream text={props.content} onOpenExternal={props.onOpenExternal} remarkPlugins={FILE_PREVIEW_REMARK_PLUGINS} rehypePlugins={FILE_PREVIEW_REHYPE_PLUGINS} urlTransform={defaultUrlTransform} />
				</FileLinkBaseProvider>
			</div>

			{searchOpen && (
				<div className={cn("absolute top-3 z-20 flex items-center gap-1 rounded-md border border-border bg-bg-page/95 px-2 py-1 shadow-md backdrop-blur-xs", hasOutline && outlineOpen ? "right-60" : "right-4")} data-testid="markdown-search-bar">
					<input
						ref={searchInputRef}
						type="text"
						value={searchQuery}
						onChange={(event) => setSearchQuery(event.target.value)}
						onKeyDown={(event) => {
							if (event.key === "Enter") {
								event.preventDefault();
								stepSearchMatch(event.shiftKey ? -1 : 1);
							} else if (event.key === "Escape") {
								event.preventDefault();
								props.onSearchOpenChange?.(false);
							}
						}}
						placeholder={t("editor.searchPlaceholder")}
						aria-label={t("editor.searchPlaceholder")}
						className="h-6 w-44 bg-transparent text-caption text-text-primary outline-none placeholder:text-muted-foreground"
					/>
					<span className="min-w-10 text-center text-micro tabular-nums text-muted-foreground">{matchCount > 0 ? `${activeMatchIndex + 1}/${matchCount}` : searchQuery.trim() ? "0/0" : ""}</span>
					<Button type="button" variant="ghost" size="icon-sm" className="size-6" disabled={matchCount === 0} title={t("editor.searchPrev")} aria-label={t("editor.searchPrev")} onClick={() => stepSearchMatch(-1)}>
						<ChevronUp size={13} aria-hidden="true" />
					</Button>
					<Button type="button" variant="ghost" size="icon-sm" className="size-6" disabled={matchCount === 0} title={t("editor.searchNext")} aria-label={t("editor.searchNext")} onClick={() => stepSearchMatch(1)}>
						<ChevronDown size={13} aria-hidden="true" />
					</Button>
					<Button type="button" variant="ghost" size="icon-sm" className="size-6" title={t("common.close")} aria-label={t("common.close")} onClick={() => props.onSearchOpenChange?.(false)}>
						<X size={13} aria-hidden="true" />
					</Button>
				</div>
			)}

			{hasOutline && !outlineOpen && (
				<Button type="button" variant="outline" size="icon-sm" className="absolute top-3 right-4 z-10 size-7 bg-bg-page/90 shadow-xs backdrop-blur-xs" title={t("editor.outlineShow")} aria-label={t("editor.outlineShow")} onClick={() => setOutlineOpen(true)} data-testid="markdown-outline-show">
					<ListTree size={14} aria-hidden="true" />
				</Button>
			)}

			{hasOutline && outlineOpen && (
				<aside className="flex h-full w-56 shrink-0 flex-col border-l border-border-subtle bg-bg-page-raised/60" aria-label={t("editor.outline")} data-testid="markdown-outline-sidebar">
					<div className="flex h-9 shrink-0 items-center justify-between border-b border-border/50 px-3">
						<span className="flex items-center gap-1.5 text-caption font-medium text-text-secondary">
							<ListTree size={13} aria-hidden="true" />
							{t("editor.outline")}
						</span>
						<Button type="button" variant="ghost" size="icon-sm" className="size-6" title={t("editor.outlineHide")} aria-label={t("editor.outlineHide")} onClick={() => setOutlineOpen(false)} data-testid="markdown-outline-hide">
							<PanelRightClose size={13} aria-hidden="true" />
						</Button>
					</div>
					<div className="flex shrink-0 items-center gap-1 border-b border-border/40 px-2 py-1.5" role="group" aria-label={t("editor.outline")}>
						{OUTLINE_LEVEL_OPTIONS.map((option) => {
							const selected = maxLevel === option.maxLevel;
							const text = option.label === "all" ? t("editor.outlineAll") : option.label;
							const title = option.label === "all" ? t("editor.outlineAll") : t("editor.outlineLevelTitle", { level: option.maxLevel });
							return (
								<button
									key={option.maxLevel}
									type="button"
									title={title}
									aria-pressed={selected}
									onClick={() => setMaxLevel(option.maxLevel)}
									data-testid={`markdown-outline-level-${option.maxLevel}`}
									className={cn("flex-1 rounded-sm px-1.5 py-0.5 text-center text-micro transition-colors", selected ? "bg-bg-active font-medium text-text-primary" : "text-muted-foreground hover:bg-bg-hover hover:text-text-primary")}
								>
									{text}
								</button>
							);
						})}
					</div>
					{/* scroll-ok: bounded —— 单篇文档标题大纲，条目量受单文件大小上限约束。 */}
					<nav ref={outlineNavRef} className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
						{visibleHeadings.length === 0 ? (
							<p className="px-2 py-3 text-center text-caption text-muted-foreground">{t("editor.outlineEmptyAtLevel")}</p>
						) : (
							<ul className="m-0 flex list-none flex-col gap-0.5 p-0">
								{visibleHeadings.map((item) => {
									const indentLevel = Math.max(0, item.level - minLevel);
									const active = item.index === activeVisibleIndex;
									return (
										<li key={item.id}>
											<button
												type="button"
												title={item.text}
												data-outline-active={active ? "true" : undefined}
												onClick={() => jumpToHeading(item.index)}
												style={{ paddingLeft: `${8 + indentLevel * 12}px` }}
												className={cn("w-full truncate rounded-sm py-1 pr-2 text-left text-caption leading-snug transition-colors", active ? "bg-bg-active font-medium text-text-primary" : "text-muted-foreground hover:bg-bg-hover hover:text-text-primary")}
											>
												{item.text}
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
