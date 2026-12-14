import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ListTree, PanelRightClose } from "lucide-react";
import rehypeKatex from "rehype-katex";
import { cn } from "../../../lib/utils";
import { t } from "../../../i18n";
import { remarkGfmNoSingleTilde, remarkRecoverBoldAutolinks } from "../../../utils/markdownPlugins";
import { Button } from "../../ui-shadcn/button";
import { FileLinkBaseProvider } from "../../session/FileLinkBase";
import { defaultUrlTransform } from "../../session/MarkdownLinkCore";
import { UNTRUSTED_MARKDOWN_REHYPE_PLUGINS } from "../../session/markdownSanitize";
import { MarkdownStream } from "../../session/MarkdownStream";
import { extractMarkdownHeadings, filterHeadingsByMaxLevel, findActiveVisibleHeadingIndex } from "./markdownOutline";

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
	const rafRef = useRef<number | null>(null);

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
		const container = scrollContainerRef.current;
		if (!container || headings.length === 0) return;
		const elements = getRenderedHeadingElements();
		if (elements.length === 0) return;

		const containerTop = container.getBoundingClientRect().top;
		let current = 0;
		for (let i = 0; i < elements.length && i < headings.length; i++) {
			const top = elements[i].getBoundingClientRect().top - containerTop;
			if (top <= 48) current = i;
			else break;
		}
		setActiveIndex(current);
	}, [getRenderedHeadingElements, headings.length]);

	const handleScroll = useCallback(() => {
		if (rafRef.current !== null) return;
		rafRef.current = window.requestAnimationFrame(() => {
			rafRef.current = null;
			syncActiveHeading();
		});
	}, [syncActiveHeading]);

	useEffect(() => {
		setActiveIndex(0);
		return () => {
			if (rafRef.current !== null) {
				window.cancelAnimationFrame(rafRef.current);
				rafRef.current = null;
			}
		};
	}, [props.content]);

	const jumpToHeading = useCallback(
		(index: number) => {
			const elements = getRenderedHeadingElements();
			const target = elements[index];
			if (!target) return;
			setActiveIndex(index);
			target.scrollIntoView({ behavior: "smooth", block: "start" });
		},
		[getRenderedHeadingElements],
	);

	const hasOutline = headings.length > 0;

	return (
		<div className="relative flex h-full min-h-0 w-full overflow-hidden">
			{/* scroll-ok: text —— 单一 Markdown 文档正文，非列表无法虚拟化。 */}
			<div ref={scrollContainerRef} onScroll={handleScroll} className="markdown-body markdown-preview-chrome h-full min-w-0 flex-1 overflow-y-auto px-6 py-6 text-body text-text-primary font-sans">
				<FileLinkBaseProvider baseDir={props.baseDir} projectId={props.projectId} projectRoot={props.projectRoot} remoteRoot={props.remoteRoot} sessionId={props.sessionId}>
					<MarkdownStream text={props.content} onOpenExternal={props.onOpenExternal} remarkPlugins={FILE_PREVIEW_REMARK_PLUGINS} rehypePlugins={FILE_PREVIEW_REHYPE_PLUGINS} urlTransform={defaultUrlTransform} />
				</FileLinkBaseProvider>
			</div>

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
					<nav className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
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
