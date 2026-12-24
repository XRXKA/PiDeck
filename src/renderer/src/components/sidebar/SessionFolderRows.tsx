/**
 * 项目内多级嵌套会话目录树渲染组件。
 *
 * - 折叠态持久化到 localStorage（sidebar.sessionFolders.collapsed）；
 * - 搜索词非空时忽略折叠态，直接展开命中分支；
 * - 每个目录行展示名称、子树存活会话数、待确认 Ask 徽章，以及 hover 浮层操作（新建子目录 / 重命名 / 删除）。
 */
import { useEffect, useState, type ReactNode } from "react";
import { useSetAtom } from "jotai";
import { ChevronRight, Ellipsis, Folder, FolderOpen, FolderPlus, Pencil, Trash2 } from "lucide-react";
import { SESSION_FOLDER_MAX_DEPTH } from "../../../../shared/types/sessionFolders";
import { sessionFolderDialogAtom } from "../../atoms/session-folder-atoms";
import { desktopApi } from "../../desktopApi";
import { t } from "../../i18n";
import { cn } from "../../lib/utils";
import { countPendingAsksForSessions, type AskRequestEntry } from "../../utils/askUi";
import { showNotice } from "../../utils/notice";
import { Button } from "../ui-shadcn/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "../ui-shadcn/dropdown-menu";
import { PendingAskBadge } from "./PendingAskBadge";
import { isSessionDragEvent, resolveDroppedSessionId, type SessionFolderTreeNode } from "./sessionFoldersModel";
import { SIDEBAR_ICON_ACTION_CLASS } from "./sidebarRowStyles";

const COLLAPSED_STORAGE_KEY = "sidebar.sessionFolders.collapsed";

function readCollapsedSet(): Set<string> {
	try {
		const raw = localStorage.getItem(COLLAPSED_STORAGE_KEY);
		const parsed = raw ? (JSON.parse(raw) as unknown) : [];
		return Array.isArray(parsed) ? new Set(parsed.filter((id): id is string => typeof id === "string")) : new Set();
	} catch {
		return new Set();
	}
}

function writeCollapsedSet(ids: Set<string>): void {
	try {
		localStorage.setItem(COLLAPSED_STORAGE_KEY, JSON.stringify([...ids]));
	} catch {
		/* localStorage 不可用时退化为内存态。 */
	}
}

const folderRowClass = "group/folder relative flex min-h-7 w-full items-center gap-1 rounded-lg border border-transparent px-1.5 py-0 text-left text-caption font-medium text-foreground transition-[background-color,border-color] duration-base hover:border-border-subtle hover:bg-bg-hover";

export function SessionFolderRows(props: {
	nodes: readonly SessionFolderTreeNode[];
	projectId: string;
	projectSessionIds: ReadonlySet<string>;
	search: string;
	sessionRuntimeUiById: Readonly<Record<string, { requests?: Record<string, AskRequestEntry> }>>;
	sortSessionIds?: (sessionIds: readonly string[]) => string[];
	renderSessionById: (sessionId: string) => ReactNode;
}) {
	const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => readCollapsedSet());
	const [dragOverFolderId, setDragOverFolderId] = useState<string | null>(null);
	const setDialog = useSetAtom(sessionFolderDialogAtom);
	const isSearching = props.search.trim().length > 0;

	useEffect(() => {
		if (!dragOverFolderId) return;
		const clear = () => setDragOverFolderId(null);
		window.addEventListener("dragend", clear);
		window.addEventListener("drop", clear);
		return () => {
			window.removeEventListener("dragend", clear);
			window.removeEventListener("drop", clear);
		};
	}, [dragOverFolderId]);

	if (props.nodes.length === 0) return null;

	const toggleFolder = (folderId: string) => {
		setCollapsedIds((current) => {
			const next = new Set(current);
			if (next.has(folderId)) next.delete(folderId);
			else next.add(folderId);
			writeCollapsedSet(next);
			return next;
		});
	};

	const expandFolder = (folderId: string) => {
		setCollapsedIds((current) => {
			if (!current.has(folderId)) return current;
			const next = new Set(current);
			next.delete(folderId);
			writeCollapsedSet(next);
			return next;
		});
	};

	const renderNode = (node: SessionFolderTreeNode): ReactNode => {
		const collapsed = !isSearching && collapsedIds.has(node.folder.id);
		const pendingAskCount = countPendingAsksForSessions(node.subtreeSessionIds, props.sessionRuntimeUiById);
		const canCreateSubfolder = node.depth < SESSION_FOLDER_MAX_DEPTH;
		const isDragOver = dragOverFolderId === node.folder.id;
		const FolderIcon = collapsed ? Folder : FolderOpen;

		return (
			<div key={node.folder.id} data-testid={`session-folder-${node.folder.id}`} className="flex flex-col gap-0.5">
				<div
					data-session-folder-row={node.folder.id}
					className={cn(folderRowClass, isDragOver && "border-primary bg-accent/20 text-foreground ring-1 ring-primary/40")}
					onDragEnter={(event) => {
						if (!isSessionDragEvent(event.dataTransfer)) return;
						event.preventDefault();
						event.stopPropagation();
						setDragOverFolderId(node.folder.id);
					}}
					onDragOver={(event) => {
						if (!isSessionDragEvent(event.dataTransfer)) return;
						event.preventDefault();
						event.stopPropagation();
						event.dataTransfer.dropEffect = "move";
						if (dragOverFolderId !== node.folder.id) setDragOverFolderId(node.folder.id);
					}}
					onDragLeave={(event) => {
						if (!event.currentTarget.contains(event.relatedTarget as Node | null) && dragOverFolderId === node.folder.id) {
							setDragOverFolderId(null);
						}
					}}
					onDrop={(event) => {
						if (!isSessionDragEvent(event.dataTransfer)) return;
						event.preventDefault();
						event.stopPropagation();
						setDragOverFolderId(null);
						const sessionId = resolveDroppedSessionId(event.dataTransfer, props.projectSessionIds);
						if (!sessionId || node.folder.sessionIds.includes(sessionId)) return;
						expandFolder(node.folder.id);
						void desktopApi.sessionFolders.moveSession({ projectId: props.projectId, sessionId, folderId: node.folder.id }).catch((error) => showNotice(error instanceof Error ? error.message : t("sessionFolder.operationFailed"), 4000, "error"));
					}}
				>
					<button type="button" className="flex min-w-0 flex-1 items-center gap-1 py-1 text-left transition-[padding-right] group-hover/folder:pr-12 group-focus-within/folder:pr-12" aria-expanded={!collapsed} onClick={() => toggleFolder(node.folder.id)}>
						<ChevronRight size={12} className={cn("shrink-0 text-muted-foreground transition-transform", !collapsed && "rotate-90")} aria-hidden="true" />
						<FolderIcon size={13} className="shrink-0 text-muted-foreground" aria-hidden="true" />
						<span className="min-w-0 truncate">{node.folder.name}</span>
						{pendingAskCount > 0 && <PendingAskBadge count={pendingAskCount} />}
						<span className="shrink-0 text-micro font-normal tabular-nums text-muted-foreground/70">{node.totalSessionCount}</span>
					</button>
					<div className="pointer-events-none absolute right-1 top-1/2 flex -translate-y-1/2 items-center gap-0.5 opacity-0 transition-opacity duration-fast group-hover/folder:pointer-events-auto group-hover/folder:opacity-100 group-focus-within/folder:pointer-events-auto group-focus-within/folder:opacity-100">
						{canCreateSubfolder && (
							<Button
								type="button"
								variant="ghost"
								size="icon-xs"
								className={SIDEBAR_ICON_ACTION_CLASS}
								aria-label={t("sessionFolder.createSubfolder")}
								title={t("sessionFolder.createSubfolder")}
								onClick={(event) => {
									event.stopPropagation();
									setDialog({ kind: "create", projectId: props.projectId, parentId: node.folder.id, parentName: node.folder.name });
								}}
							>
								<FolderPlus size={12} aria-hidden="true" />
							</Button>
						)}
						<DropdownMenu>
							<DropdownMenuTrigger asChild>
								<Button type="button" variant="ghost" size="icon-xs" className={SIDEBAR_ICON_ACTION_CLASS} aria-label={t("sidebar.moreActions")} title={t("sidebar.moreActions")} onClick={(event) => event.stopPropagation()}>
									<Ellipsis size={12} aria-hidden="true" />
								</Button>
							</DropdownMenuTrigger>
							<DropdownMenuContent align="end" className="min-w-36">
								{canCreateSubfolder && (
									<DropdownMenuItem onSelect={() => setDialog({ kind: "create", projectId: props.projectId, parentId: node.folder.id, parentName: node.folder.name })}>
										<FolderPlus className="size-3.5" aria-hidden="true" />
										{t("sessionFolder.createSubfolder")}
									</DropdownMenuItem>
								)}
								<DropdownMenuItem onSelect={() => setDialog({ kind: "rename", folder: node.folder })}>
									<Pencil className="size-3.5" aria-hidden="true" />
									{t("common.rename")}
								</DropdownMenuItem>
								<DropdownMenuSeparator />
								<DropdownMenuItem variant="destructive" onSelect={() => setDialog({ kind: "delete", folder: node.folder })}>
									<Trash2 className="size-3.5" aria-hidden="true" />
									{t("sessionFolder.deleteFolder")}
								</DropdownMenuItem>
							</DropdownMenuContent>
						</DropdownMenu>
					</div>
				</div>
				{!collapsed && (
					<div className="ml-3 flex flex-col gap-0.5 border-l border-border-subtle/60 pl-1.5">
						{node.children.map(renderNode)}
						{(props.sortSessionIds ? props.sortSessionIds(node.directSessionIds) : node.directSessionIds).map((sessionId) => props.renderSessionById(sessionId))}
						{node.children.length === 0 && node.directSessionIds.length === 0 && <div className="px-2 py-1 text-micro text-muted-foreground/60">{t("sessionFolder.empty")}</div>}
					</div>
				)}
			</div>
		);
	};

	return <div className="mb-1 flex flex-col gap-0.5">{props.nodes.map(renderNode)}</div>;
}
