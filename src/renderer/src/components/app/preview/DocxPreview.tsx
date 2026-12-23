import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DocxEditor, defineFontResolver, useDocumentOutline, useNavigationPane, type DocxEditorRef, type FontConfigurationFragment } from "@docx-editor.dev/react";
import zhCN from "@docx-editor.dev/i18n/zh-CN";
import "@docx-editor.dev/react/styles.css";
import "../../../styles/docx-pideck.css";
import type { ProjectFileAccessScope, ProjectFileTarget } from "../../../../../shared/types";
import { t } from "../../../i18n";
import { cn } from "../../../lib/utils";
import { bytesToBase64 } from "../../../utils/base64Bytes";
import { registerEditorFindHandler } from "../../../utils/editorFindBridge";
import { showNotice } from "../../../utils/notice";
import { invalidateBinaryBytesCache } from "./BinaryFilePreview";
import { buildNumberedOutlineLabels } from "./docxOutlineNumbering";
import { createOutlineJumpGuard, useScrollActiveOutlineItem } from "./outlineScrollSync";

const DEFAULT_DOCX_FONT_FAMILY = "Microsoft YaHei";
const SUPPORTED_WINDOWS_FAMILIES = ["Microsoft YaHei", "微软雅黑", "SimSun", "宋体", "SimHei", "黑体", "KaiTi", "楷体", "FangSong", "仿宋", "Calibri", "Arial", "Times New Roman", "Consolas"] as const;

const KNOWN_FAMILY_SET = new Set(SUPPORTED_WINDOWS_FAMILIES.map((name) => name.toLowerCase()));

/**
 * 默认字体使用微软雅黑；当文档引用了本机不存在的字体（如 HuaweiSans）时，
 * 统一映射到微软雅黑替换，避免字体告警条打断阅读。
 */
const msYaHeiFontResolver = defineFontResolver((request): FontConfigurationFragment => {
	const substitutions = (request.faces ?? [])
		.filter((face) => !KNOWN_FAMILY_SET.has(face.family.toLowerCase()))
		.map((face) => ({
			from: face,
			to: { family: DEFAULT_DOCX_FONT_FAMILY, weight: face.weight, style: face.style },
			match: "metric" as const,
		}));

	return {
		supportedFamilies: SUPPORTED_WINDOWS_FAMILIES,
		sources: [],
		substitutions,
		defaultFont: { family: DEFAULT_DOCX_FONT_FAMILY, sizeHalfPoints: 22 },
	} as FontConfigurationFragment;
});

function NumberedNavigationHeadings() {
	const { tab } = useNavigationPane();
	const { items, selectedBlockId, goTo, isEmpty } = useDocumentOutline();
	const [filter, setFilter] = useState("");
	const listRef = useRef<HTMLDivElement | null>(null);
	const jumpGuardRef = useRef(createOutlineJumpGuard());
	const labels = useMemo(() => buildNumberedOutlineLabels(items), [items]);
	useScrollActiveOutlineItem(listRef, selectedBlockId, tab === "headings", jumpGuardRef);

	if (tab !== "headings") return null;

	const needle = filter.trim().toLowerCase();
	const visible = items.map((item, idx) => ({ item, label: labels[idx] })).filter(({ label }) => !needle || label.toLowerCase().includes(needle));

	return (
		<div className="flex min-h-0 flex-1 flex-col overflow-hidden px-2 py-2">
			<input
				type="text"
				value={filter}
				onChange={(event) => setFilter(event.target.value)}
				placeholder={t("editor.searchPlaceholder")}
				aria-label={t("editor.searchPlaceholder")}
				className="mb-2 h-7 w-full shrink-0 rounded border border-border bg-bg-input px-2 text-caption text-text-primary outline-none placeholder:text-muted-foreground"
			/>
			{/* scroll-ok: bounded —— 单篇 Word 文档的大纲标题列表，条目数随文档结构自然有界。 */}
			<div ref={listRef} className="min-h-0 flex-1 overflow-y-auto">
				{isEmpty ? (
					<p className="px-2 py-3 text-center text-caption text-muted-foreground">{t("editor.outlineEmptyAtLevel")}</p>
				) : visible.length === 0 ? (
					<p className="px-2 py-3 text-center text-caption text-muted-foreground">{t("editor.outlineEmptyAtLevel")}</p>
				) : (
					<ul className="m-0 flex list-none flex-col gap-0.5 p-0">
						{visible.map(({ item, label }) => {
							const active = selectedBlockId === item.heading.blockId;
							return (
								<li key={item.heading.blockId}>
									<button
										type="button"
										title={label}
										data-outline-active={active ? "true" : undefined}
										onClick={() => {
											jumpGuardRef.current.beginJump();
											goTo(item.heading.blockId);
										}}
										style={{ paddingLeft: `${8 + Math.max(0, item.depth) * 12}px` }}
										className={cn("w-full truncate rounded-sm py-1 pr-2 text-left text-caption leading-snug transition-colors", active ? "bg-bg-active font-medium text-text-primary" : "text-muted-foreground hover:bg-bg-hover hover:text-text-primary")}
									>
										{label}
									</button>
								</li>
							);
						})}
					</ul>
				)}
			</div>
		</div>
	);
}

/**
 * Word（.docx）内置编辑器（基于 @docx-editor.dev/react）：
 * - 隐藏重复标题行，与 PiDeck 顶部操作栏融合
 * - 自带带层级编号的大纲目录（Headings）与文内搜索（Find / Ctrl+F）导航面板
 * - 默认字体及缺失字体统一使用微软雅黑替换，支持 Ctrl+S / 工具栏保存写回磁盘
 */
export default function DocxPreview(props: { bytes: Uint8Array; filePath?: string | ProjectFileTarget; fileAccessScope?: ProjectFileAccessScope; readOnly?: boolean; theme?: "light" | "dark"; onDirtyChange?: (dirty: boolean) => void }) {
	const editorRef = useRef<DocxEditorRef | null>(null);
	const hostRef = useRef<HTMLDivElement | null>(null);
	const [navOpen, setNavOpen] = useState(true);
	const [navTab, setNavTab] = useState<"headings" | "find" | "goto">("headings");
	const [saving, setSaving] = useState(false);

	const title = useMemo(() => {
		if (!props.filePath) return "document.docx";
		const raw = typeof props.filePath === "string" ? props.filePath : props.filePath.relativePath;
		return raw.split(/[/\\]/).pop() || "document.docx";
	}, [props.filePath]);

	const handleSave = useCallback(async () => {
		if (props.readOnly || !props.filePath || saving) return;
		const writeBinary = window.piDesktop?.files?.writeBase64;
		if (!writeBinary || !editorRef.current) return;
		setSaving(true);
		try {
			const buffer = await editorRef.current.save();
			if (!buffer) return;
			const base64 = bytesToBase64(new Uint8Array(buffer));
			await writeBinary(props.filePath, base64, props.fileAccessScope);
			invalidateBinaryBytesCache();
			props.onDirtyChange?.(false);
			showNotice(t("editor.saved"), 2000);
		} catch (error) {
			showNotice(t("editor.saveFailedBanner", { error: error instanceof Error ? error.message : String(error) }), 4000, "error");
		} finally {
			setSaving(false);
		}
	}, [props.readOnly, props.filePath, props.fileAccessScope, props.onDirtyChange, saving]);

	useEffect(() => {
		return registerEditorFindHandler(() => {
			if (!hostRef.current?.isConnected || hostRef.current.closest(".hidden")) return false;
			setNavTab("find");
			setNavOpen(true);
			return true;
		});
	}, []);

	useEffect(() => {
		if (props.readOnly) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "s") return;
			const el = hostRef.current;
			if (!el || !el.isConnected || el.closest(".hidden")) return;
			event.preventDefault();
			event.stopPropagation();
			void handleSave();
		};
		window.addEventListener("keydown", onKeyDown, true);
		return () => window.removeEventListener("keydown", onKeyDown, true);
	}, [props.readOnly, handleSave]);

	return (
		<div ref={hostRef} className="docx-editor-pideck relative h-full w-full overflow-hidden">
			<DocxEditor
				ref={editorRef}
				document={props.bytes}
				fonts={msYaHeiFontResolver}
				localFonts="detect"
				fontNotice={false}
				mode={props.readOnly ? "view" : "edit"}
				colorMode={props.theme ?? "dark"}
				i18n={zhCN}
				title={title}
				menu={{ reportIssue: false }}
				navigation={{
					open: navOpen,
					onOpenChange: setNavOpen,
					tab: navTab,
					onTabChange: (tab) => {
						if (tab === "headings" || tab === "find" || tab === "goto") setNavTab(tab);
					},
					children: (
						<>
							<DocxEditor.Navigation.Header />
							<DocxEditor.Navigation.Tabs />
							<NumberedNavigationHeadings />
							<DocxEditor.Navigation.Find />
							<DocxEditor.Navigation.GoTo />
						</>
					),
				}}
				onChange={() => props.onDirtyChange?.(true)}
				onSave={props.readOnly ? undefined : () => void handleSave()}
			/>
		</div>
	);
}
