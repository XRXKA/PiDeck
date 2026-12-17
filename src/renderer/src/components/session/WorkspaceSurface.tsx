import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, Folder, X } from "lucide-react";
import { Button } from "../ui-shadcn/button";
import { Collapsible, CollapsibleContent } from "../ui-shadcn/collapsible";
import { t } from "../../i18n";
import type { WorkspaceDrawerPanel } from "../../hooks/useWorkspacePanels";
import type { FileTreeNode, Project, ProjectFileTarget, SessionSummary } from "../../../../shared/types";
import { FilesPanel } from "./FilesPanel";
import { SessionsPanel } from "./SessionHistoryPanel";

// 兼容导出：会话历史弹窗已迁到 SessionHistoryPanel（> 600 行红线），
// SurfaceComponents 的「DrawerContent / SessionFileSummary / SessionHistoryModal」汇总出口保持不变。
export { SessionHistoryModal } from "./SessionHistoryPanel";

// Button 收口状态（P0 UI 统一）：抽屉头部/文件工具行图标按钮已换 shadcn Button（ghost + 原 tailwind class 保留）。
// 保留原生 button（内容排版/折叠区块语义 + 自定义 CSS 驱动，P2 CSS 收口时迁移）：
// session-file-summary-header / -row / -toggle（会话文件摘要）、session-card-inner（会话卡片整卡）、
// session-card-expand-btn（子会话折叠）。

type DiffFileHandler = (path: string, originalContent?: string, content?: string) => void;

type SessionModifiedFile = {
	path: string;
	toolName: string;
	status: string;
	changedLines?: number;
	originalContent?: string;
	content?: string;
};

export function DrawerContent(props: {
	panel: WorkspaceDrawerPanel;
	visible?: boolean;
	project?: Project;
	/** 文件面板所属项目 id：会话历史面板用不到，但文件树与按名称搜索必须靠它（缺了搜索入口不渲染） */
	projectId?: string;
	/** 文件搜索的内容检索能力：远端/WSL 为 false（缺省 true 保持本机行为） */
	contentSearchSupported?: boolean;
	files: FileTreeNode[];
	/** 文件树内容代次（owner 在 useProjectSync 的 useFileTreeContentState）：树内容真的变了才 +1，驱动着色防抖重拉 */
	fileTreeContentRevision: number;
	sessions: SessionSummary[];
	sessionsLoading?: boolean;
	expandedDirs: Set<string>;
	onToggleDirectory: (path: string) => void;
	onCollapseAllDirectories: () => void;
	onRevealDirectory?: (relativeDir: string) => Promise<void> | void;
	onClose: () => void;
	onFileContextMenu: (node: FileTreeNode, x: number, y: number) => void;
	onRefreshFiles: () => void;
	onOpenFolder?: () => void;
	onRefreshSessions: () => void;
	onOpenSession: (session: SessionSummary) => void;
	onRenameSession: (filePath: string, newName: string) => void;
	onCopySession: (session: SessionSummary) => void | Promise<void>;
	onExportSession: (session: SessionSummary) => void | Promise<void>;
	onDeleteSession: (session: SessionSummary) => void | Promise<void>;
	onOpenFile?: (path: string | ProjectFileTarget) => void;
	/** 单击默认预览；第二参 permanent = 双击常驻 */
	onViewFile?: (path: string | ProjectFileTarget, openMode?: "preview" | "permanent") => void;
	/** 项目根目录：面板空白处拖入/粘贴/右键的落点 */
	projectRoot?: string;
	/** 从 OS 拖入文件到目录或面板空白区域（复制） */
	onDropFiles?: (targetDir: string, files: FileList) => void;
	/** 粘贴剪贴板文件到目标目录（Ctrl+V / 右键菜单） */
	onPasteFiles?: (targetDir: string) => void;
	/** 文件树内部拖拽移动文件/目录到目标目录 */
	onMoveFiles?: (sourcePaths: string[], targetDir: string) => void;
	/** 目录 listing 失败后的重试入口（关-开重拉） */
	onRetryDirectory?: (path: string) => void;
}) {
	const title = props.panel === "files" ? null : props.project ? t("drawer.projectSessions", { name: props.project.name }) : t("drawer.historyTitle");
	return (
		<>
			{/* 文件抽屉：去掉「文件 + ×」顶栏，关闭改走右侧 rail；会话历史仍保留顶栏。 */}
			{props.panel !== "files" && title && (
				<div className="drawer-header flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border/40 bg-bg-page-raised px-3">
					<strong className="truncate text-sm font-semibold text-foreground">{title}</strong>
					<div className="drawer-header-actions flex shrink-0 items-center gap-1">
						<Button type="button" variant="ghost" size="icon-sm" className="inline-grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-accent-foreground" title={t("drawer.closePanel")} aria-label={t("drawer.closePanel")} onClick={props.onClose}>
							<X size={16} />
						</Button>
					</div>
				</div>
			)}
			{props.panel === "files" && (
				<FilesPanel
					visible={props.visible !== false}
					projectId={props.projectId ?? props.project?.id}
					contentSearchSupported={props.contentSearchSupported}
					files={props.files}
					fileTreeContentRevision={props.fileTreeContentRevision}
					expandedDirs={props.expandedDirs}
					onToggleDirectory={props.onToggleDirectory}
					onCollapseAll={props.onCollapseAllDirectories}
					onRevealDirectory={props.onRevealDirectory}
					onFileContextMenu={props.onFileContextMenu}
					onRefreshFiles={props.onRefreshFiles}
					onOpenFolder={props.onOpenFolder}
					onOpenFile={props.onOpenFile}
					onViewFile={props.onViewFile}
					projectRoot={props.projectRoot}
					onDropFiles={props.onDropFiles}
					onMoveFiles={props.onMoveFiles}
					onPasteFiles={props.onPasteFiles}
					onRetryDirectory={props.onRetryDirectory}
				/>
			)}
			{props.panel === "sessions" && <SessionsPanel sessions={props.sessions} onRefresh={props.onRefreshSessions} onOpen={props.onOpenSession} onRename={props.onRenameSession} onCopy={props.onCopySession} onExport={props.onExportSession} onDelete={props.onDeleteSession} />}
		</>
	);
}

const SESSION_FILE_SUMMARY_COLLAPSED_KEY_PREFIX = "pid:session-file-summary-collapsed:";
const SESSION_FILE_SUMMARY_FILE_LIST_EXPANDED_KEY_PREFIX = "pid:session-file-summary-file-list-expanded:";

/** 读取指定 session 的折叠状态(无存储返回默认值) */
function loadCollapsed(sessionKey: string | null): boolean {
	if (!sessionKey || typeof window === "undefined") return true;
	const stored = localStorage.getItem(SESSION_FILE_SUMMARY_COLLAPSED_KEY_PREFIX + sessionKey);
	return stored !== null ? stored === "true" : true;
}

function loadFileListExpanded(sessionKey: string | null): boolean {
	if (!sessionKey || typeof window === "undefined") return false;
	const stored = localStorage.getItem(SESSION_FILE_SUMMARY_FILE_LIST_EXPANDED_KEY_PREFIX + sessionKey);
	return stored !== null ? stored === "true" : false;
}

export function SessionFileSummary(props: {
	files: SessionModifiedFile[];
	onOpenFile?: (path: string | ProjectFileTarget) => void;
	onDiffFile?: DiffFileHandler;
	/** sessionIdOrPath: 会话唯一标识(如 sessionPath),用于按 agent/session 隔离折叠状态。
	 *  组件卸载后再次挂载相同标识时,恢复之前保存的折叠偏好。 */
	sessionIdOrPath?: string;
}) {
	const [collapsed, setCollapsed] = useState(() => loadCollapsed(props.sessionIdOrPath ?? null));
	const [fileListExpanded, setFileListExpanded] = useState(() => loadFileListExpanded(props.sessionIdOrPath ?? null));
	const prevSessionRef = useRef(props.sessionIdOrPath);

	// 当 sessionIdOrPath 变化时重新从 localStorage 读取
	useEffect(() => {
		if (prevSessionRef.current === props.sessionIdOrPath) return;
		prevSessionRef.current = props.sessionIdOrPath;
		setCollapsed(loadCollapsed(props.sessionIdOrPath ?? null));
		setFileListExpanded(loadFileListExpanded(props.sessionIdOrPath ?? null));
	}, [props.sessionIdOrPath]);

	// 仅在用户主动点击时写 localStorage,不在 sessionIdOrPath 切换时误写
	const handleToggleCollapsed = useCallback(() => {
		setCollapsed((prev) => {
			const next = !prev;
			if (props.sessionIdOrPath) {
				localStorage.setItem(SESSION_FILE_SUMMARY_COLLAPSED_KEY_PREFIX + props.sessionIdOrPath, String(next));
			}
			return next;
		});
	}, [props.sessionIdOrPath]);

	const handleToggleFileList = useCallback(() => {
		setFileListExpanded((prev) => {
			const next = !prev;
			if (props.sessionIdOrPath) {
				localStorage.setItem(SESSION_FILE_SUMMARY_FILE_LIST_EXPANDED_KEY_PREFIX + props.sessionIdOrPath, String(next));
			}
			return next;
		});
	}, [props.sessionIdOrPath]);

	const visibleFiles = fileListExpanded ? props.files : props.files.slice(0, 4);
	const hiddenCount = Math.max(0, props.files.length - visibleFiles.length);

	// 无文件时不渲染
	if (props.files.length === 0) return null;

	return (
		<section className="session-file-summary-list-card" aria-label={t("drawer.modifiedFilesAria")}>
			<button className="session-file-summary-header" type="button" onClick={handleToggleCollapsed} aria-expanded={!collapsed}>
				<ChevronDown size={14} className={`session-file-summary-chevron${collapsed ? "" : " open"}`} />
				<span className="session-file-summary-title-span">{t("drawer.modifiedFiles")}</span>
				<small className="session-file-summary-count">
					{props.files.length} {t("app.files")}
				</small>
			</button>
			{/* 折叠体走共享折叠原语（真高度渐变 + exit 后卸载 + reduced-motion 回退）；
			    display:contents 根不生成盒子，折叠态零空档；列表与 +N 按钮合一收进单个折叠体。 */}
			<Collapsible open={!collapsed} className="contents">
				<CollapsibleContent>
					<ul className="session-file-summary-list">
						{visibleFiles.map((file) => {
							const fileName = file.path.split(/[/\\]/).pop() ?? file.path;
							return (
								<li key={file.path}>
									<button className="session-file-summary-row" type="button" title={file.path} onClick={() => props.onDiffFile?.(file.path, file.originalContent, file.content)}>
										<span className="session-file-summary-name">{fileName}</span>
									</button>
								</li>
							);
						})}
					</ul>
					{props.files.length > 4 && (
						<button className="session-file-summary-toggle" type="button" onClick={handleToggleFileList}>
							{fileListExpanded ? t("common.collapse") : t("drawer.moreFiles", { count: hiddenCount })}
						</button>
					)}
				</CollapsibleContent>
			</Collapsible>
		</section>
	);
}
