import { useAtom, useAtomValue } from "jotai";
import { ChevronsDownUp, Folder, FolderOpen, FolderTree, LocateFixed, RefreshCw, Search } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FileTreeNode, Project, ProjectFileTarget } from "../../../../shared/types";
import { activeEditorFileAtom, compactMiddlePackagesAtom } from "../../atoms/app-ui-atoms";
import { projectByIdAtomFamily } from "../../atoms/project-atoms";
import { useFileTreeGitStatus } from "../../hooks/files/useFileTreeGitStatus";
import { useFileTreeGitStatusRefresh } from "../../hooks/files/useFileTreeGitStatusRefresh";
import { useFilesPanelActiveSync, useFilesPanelRepoFilter } from "../../hooks/files/useFilesPanelRepoFilter";
import { useFileSearch } from "../../hooks/useFileSearch";
import { useLazyListWindow } from "../../hooks/useLazyListWindow";
import { useProjectServices } from "../../hooks/useProjectServices";
import { t } from "../../i18n";
import { cn } from "../../lib/utils";
import type { ProjectServices } from "../../services/projectServiceContracts";
import { requestEditorFind } from "../../utils/editorFindBridge";
import { isEditableTarget, isFileSearchShortcut, isTypeToSearchKey } from "../../utils/fileSearchTrigger";
import { compactMiddlePackages } from "../../utils/fileTreeCompact";
import { fileTreeNodeKey } from "../../utils/fileTreeLazy";
import { FILE_TREE_RENDER_BATCH } from "../../utils/fileTreeRenderBudget";
import { filterFileTreeByRepos } from "../../utils/fileTreeRepoFilter";
import { FILE_SORT_DEFAULT_DIRECTION, FILE_SORT_OPTIONS, type FileSortDirection, type FileSortMode, sortFileNodes } from "../../utils/fileTreeSort";
import { useFileTreeStickyAppearance } from "../../hooks/files/useFileTreeStickyAppearance";
import { Button } from "../ui-shadcn/button";
import { AllReposHiddenNotice, GitIssueFilterDropdown, GitRepoFilterDropdown } from "../workspace/GitRepoVisibilityBar";
import { FileSearchResults } from "./FileSearchResults";
import { FileSortControl } from "./FileSortControl";
import { FilesToolbarVisibilityMenu } from "./FilesToolbarVisibilityMenu";
import { FileTreeNodeRow } from "./FileTreeRows";
import { filesHiddenToolbarButtonsAtom, isFilesToolbarButtonVisible } from "./filesToolbarVisibility";

export type FilesPanelProps = {
	visible?: boolean;
	projectId?: string;
	contentSearchSupported?: boolean;
	files: FileTreeNode[];
	fileTreeContentRevision: number;
	expandedDirs: Set<string>;
	onToggleDirectory: (path: string) => void;
	onFileContextMenu: (node: FileTreeNode, x: number, y: number) => void;
	onRefreshFiles: () => void;
	onCollapseAll?: () => void;
	onRevealDirectory?: (relativeDir: string) => Promise<void> | void;
	onOpenFolder?: () => void;
	onOpenFile?: (path: string | ProjectFileTarget) => void;
	onViewFile?: (path: string | ProjectFileTarget, openMode?: "preview" | "permanent") => void;
	projectRoot?: string;
	onDropFiles?: (targetDir: string, files: FileList) => void;
	onPasteFiles?: (targetDir: string) => void;
	onMoveFiles?: (sourcePaths: string[], targetDir: string) => void;
	onRetryDirectory?: (path: string) => void;
};

export function FilesPanel(props: FilesPanelProps) {
	const project = useAtomValue(projectByIdAtomFamily(props.projectId ?? ""));
	if (project === undefined) return <FilesPanelBody {...props} services={null} />;
	return <FilesPanelWithServices project={project} panelProps={props} />;
}

function FilesPanelWithServices(props: { project: Project; panelProps: FilesPanelProps }) {
	const services = useProjectServices(props.project);
	return <FilesPanelBody {...props.panelProps} projectId={props.project.id} services={services} />;
}

function FilesPanelBody(props: FilesPanelProps & { services: ProjectServices | null }) {
	const FILE_SORT_KEY = "pi-desktop:file-sort";
	const FILE_SORT_DIR_KEY = "pi-desktop:file-sort-dir";
	const [sortMode, setSortMode] = useState<FileSortMode>(() => {
		const saved = typeof window !== "undefined" ? localStorage.getItem(FILE_SORT_KEY) : null;
		return FILE_SORT_OPTIONS.some((o) => o.value === saved) ? (saved as FileSortMode) : "name";
	});
	const [sortDirection, setSortDirection] = useState<FileSortDirection>(() => {
		const saved = typeof window !== "undefined" ? localStorage.getItem(FILE_SORT_DIR_KEY) : null;
		return saved === "asc" || saved === "desc" ? saved : FILE_SORT_DEFAULT_DIRECTION["name"];
	});
	useEffect(() => {
		localStorage.setItem(FILE_SORT_KEY, sortMode);
		setSortDirection(FILE_SORT_DEFAULT_DIRECTION[sortMode]);
	}, [sortMode]);
	useEffect(() => {
		localStorage.setItem(FILE_SORT_DIR_KEY, sortDirection);
	}, [sortDirection]);

	const [compactPackages, setCompactPackages] = useAtom(compactMiddlePackagesAtom);
	const hiddenToolbarButtons = useAtomValue(filesHiddenToolbarButtonsAtom);
	const showToolbarBtn = (id: Parameters<typeof isFilesToolbarButtonVisible>[1]) => isFilesToolbarButtonVisible(hiddenToolbarButtons, id);
	const fileSearch = useFileSearch({ services: props.services, projectId: props.projectId, contentSearchSupported: props.contentSearchSupported });
	const contentSearchSupported = props.services ? props.services.capabilities.files.contentSearch : props.contentSearchSupported !== false;
	const gitStatus = useFileTreeGitStatus({ projectId: props.projectId, projectRoot: props.projectRoot });
	useFileTreeGitStatusRefresh(props.fileTreeContentRevision, gitStatus.refresh);

	const [searchOpen, setSearchOpen] = useState(false);
	const panelRef = useRef<HTMLDivElement | null>(null);
	const closeSearch = useCallback(() => {
		setSearchOpen(false);
		fileSearch.clearSearch();
		panelRef.current?.focus();
	}, [fileSearch]);

	const activeEditorFile = useAtomValue(activeEditorFileAtom);
	const repoFilter = useFilesPanelRepoFilter(props.projectId, props.fileTreeContentRevision);
	const filteredSourceFiles = useMemo(() => (repoFilter.filterActive ? filterFileTreeByRepos(props.files, repoFilter.visibleRepoPaths, repoFilter.hiddenRepoPaths) : props.files), [props.files, repoFilter.filterActive, repoFilter.visibleRepoPaths, repoFilter.hiddenRepoPaths]);
	const sortedFiles = useMemo(() => sortFileNodes(filteredSourceFiles, sortMode, sortDirection), [filteredSourceFiles, sortMode, sortDirection]);
	const displayFiles = useMemo(() => (compactPackages ? compactMiddlePackages(sortedFiles) : sortedFiles), [sortedFiles, compactPackages]);

	const [dragOverDir, setDragOverDir] = useState<string | null>(null);
	const dragCountRef = useRef(0);
	const latestPropsRef = useRef(props);
	latestPropsRef.current = props;
	const stableToggleDirectory = useCallback((path: string) => latestPropsRef.current.onToggleDirectory(path), []);
	const stableRetryDirectory = useCallback((path: string) => {
		const retry = latestPropsRef.current.onRetryDirectory;
		if (retry) retry(path);
		else latestPropsRef.current.onToggleDirectory(path);
	}, []);
	const stableFileContextMenu = useCallback((node: FileTreeNode, x: number, y: number) => latestPropsRef.current.onFileContextMenu(node, x, y), []);
	const stableOpenFile = useCallback((path: string | ProjectFileTarget) => latestPropsRef.current.onOpenFile?.(path), []);
	const stableViewFile = useCallback((path: string | ProjectFileTarget, openMode?: "preview" | "permanent") => latestPropsRef.current.onViewFile?.(path, openMode), []);
	const stableDropFiles = useCallback((targetDir: string, files: FileList) => latestPropsRef.current.onDropFiles?.(targetDir, files), []);
	const stableMoveFiles = useCallback((sourcePaths: string[], targetDir: string) => latestPropsRef.current.onMoveFiles?.(sourcePaths, targetDir), []);

	const rootWindow = useLazyListWindow(displayFiles, { pageSize: FILE_TREE_RENDER_BATCH, scrollRef: panelRef, resetKey: props.projectId });
	useFileTreeStickyAppearance(panelRef, rootWindow.visible, props.expandedDirs, !searchOpen);

	const { canRevealActiveFile, revealActiveFile } = useFilesPanelActiveSync({
		visible: props.visible !== false,
		hasFiles: displayFiles.length > 0,
		activeEditorFile,
		projectRoot: props.projectRoot,
		searchOpen,
		panelRef,
		onRevealDirectory: props.onRevealDirectory,
		filterActive: repoFilter.filterActive,
		visibleRepoPaths: repoFilter.visibleRepoPaths,
	});

	const handlePanelDragOver = (event: React.DragEvent) => {
		event.preventDefault();
		event.dataTransfer.dropEffect = "copy";
	};
	const handlePanelDrop = (event: React.DragEvent) => {
		event.preventDefault();
		setDragOverDir(null);
		dragCountRef.current = 0;
		if (event.dataTransfer.files.length > 0 && props.onDropFiles && props.projectRoot) {
			props.onDropFiles(props.projectRoot, event.dataTransfer.files);
		}
	};
	const handlePanelKeyDown = (event: React.KeyboardEvent) => {
		if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "v") {
			if (props.onPasteFiles && props.projectRoot) props.onPasteFiles(props.projectRoot);
			return;
		}
		if (!props.projectId) return;
		if (isFileSearchShortcut(event)) {
			if (isEditableTarget(event.target)) return;
			event.preventDefault();
			if (requestEditorFind()) return;
			setSearchOpen(true);
			return;
		}
		if (searchOpen || isEditableTarget(event.target)) return;
		if (isTypeToSearchKey(event)) {
			event.preventDefault();
			setSearchOpen(true);
			fileSearch.setQuery(event.key);
		}
	};
	const handlePanelMouseDown = (event: React.MouseEvent<HTMLDivElement>) => {
		if (isEditableTarget(event.target)) return;
		event.currentTarget.focus();
	};
	const handlePanelContextMenu = (event: React.MouseEvent) => {
		if (event.target !== event.currentTarget) return;
		event.preventDefault();
		if (props.projectRoot) {
			props.onFileContextMenu({ path: props.projectRoot, name: "", type: "directory", relativePath: "", children: undefined } as FileTreeNode, event.clientX, event.clientY);
		}
	};

	return (
		<div
			className="files-panel group/file-tree flex min-h-0 flex-1 flex-col overflow-x-hidden p-0"
			ref={panelRef}
			tabIndex={-1}
			onMouseDown={handlePanelMouseDown}
			onDragOver={handlePanelDragOver}
			onDragLeave={() => {
				setDragOverDir(null);
				dragCountRef.current = 0;
			}}
			onDrop={handlePanelDrop}
			onKeyDown={handlePanelKeyDown}
			onContextMenu={handlePanelContextMenu}
		>
			<div data-file-tree-toolbar="" className="panel-action-row flex h-7 min-w-0 shrink-0 flex-nowrap items-center justify-between gap-1 border-b border-border/40 bg-bg-page-raised px-2 text-xs text-muted-foreground sticky top-0 z-20">
				<div className="flex min-w-0 items-center gap-0.5">
					{!searchOpen && repoFilter.hasMultipleRepos && showToolbarBtn("issueFilter") && <GitIssueFilterDropdown issues={repoFilter.issues} selectedIssue={repoFilter.selectedIssue} onSelectIssue={repoFilter.selectIssue} compact />}
					{!searchOpen && repoFilter.hasMultipleRepos && showToolbarBtn("repoFilter") && <GitRepoFilterDropdown items={repoFilter.repoBarItems} hiddenKeys={repoFilter.hiddenKeys} selectedIssue={repoFilter.selectedIssue} onToggle={repoFilter.toggleRepo} onShowAll={repoFilter.showAll} compact />}
				</div>
				<div className="panel-action-buttons flex min-w-0 shrink-0 items-center gap-0.5">
					{showToolbarBtn("sort") && <FileSortControl sortMode={sortMode} sortDirection={sortDirection} onSortModeChange={setSortMode} onToggleDirection={() => setSortDirection((d) => (d === "asc" ? "desc" : "asc"))} />}
					{showToolbarBtn("compactPackages") && (
						<Button
							type="button"
							variant="ghost"
							size="icon-sm"
							className={cn("icon-only inline-grid size-6 place-items-center rounded-md", compactPackages ? "bg-muted text-foreground" : "text-muted-foreground hover:bg-accent hover:text-accent-foreground")}
							onClick={() => setCompactPackages((v) => !v)}
							title={t("drawer.compactPackages")}
							aria-label={t("drawer.compactPackages")}
							aria-pressed={compactPackages}
						>
							<FolderTree size={13} aria-hidden="true" />
						</Button>
					)}
					{props.projectId && showToolbarBtn("search") && (
						<Button
							type="button"
							variant="ghost"
							size="icon-sm"
							className={cn("icon-only inline-grid size-6 place-items-center rounded-md", searchOpen ? "bg-muted text-foreground" : "text-muted-foreground hover:bg-accent hover:text-accent-foreground")}
							onClick={() => (searchOpen ? closeSearch() : setSearchOpen(true))}
							title={t("drawer.fileSearch")}
							aria-label={t("drawer.fileSearch")}
							aria-pressed={searchOpen}
						>
							<Search size={13} aria-hidden="true" />
						</Button>
					)}
					{props.onOpenFolder && showToolbarBtn("openFolder") && (
						<Button type="button" variant="ghost" size="icon-sm" className="icon-only inline-grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-accent-foreground" onClick={props.onOpenFolder} title={t("drawer.openFolder")} aria-label={t("drawer.openFolder")}>
							<Folder size={13} />
						</Button>
					)}
					{showToolbarBtn("refresh") && (
						<Button
							type="button"
							variant="ghost"
							size="icon-sm"
							className="icon-only inline-grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-accent-foreground"
							onClick={() => {
								props.onRefreshFiles();
								void gitStatus.refresh();
								void repoFilter.refreshRepos();
							}}
							title={t("common.refresh")}
							aria-label={t("common.refresh")}
						>
							<RefreshCw size={13} className={repoFilter.refreshingRepos ? "animate-pideck-spin" : undefined} />
						</Button>
					)}
					{showToolbarBtn("revealActiveFile") && (
						<Button
							type="button"
							variant="ghost"
							size="icon-sm"
							className="icon-only inline-grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-accent-foreground disabled:opacity-40"
							onClick={() => void revealActiveFile()}
							title={t("drawer.revealActiveFile")}
							aria-label={t("drawer.revealActiveFile")}
							disabled={!canRevealActiveFile}
						>
							<LocateFixed size={13} />
						</Button>
					)}
					{props.onCollapseAll && showToolbarBtn("collapseAll") && (
						<Button
							type="button"
							variant="ghost"
							size="icon-sm"
							className="icon-only inline-grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-accent-foreground disabled:opacity-40"
							onClick={props.onCollapseAll}
							title={t("drawer.collapseAllDirs")}
							aria-label={t("drawer.collapseAllDirs")}
							disabled={props.expandedDirs.size === 0}
						>
							<ChevronsDownUp size={13} />
						</Button>
					)}
					<FilesToolbarVisibilityMenu />
				</div>
			</div>
			{searchOpen ? (
				<FileSearchResults
					query={fileSearch.query}
					onQueryChange={fileSearch.setQuery}
					results={fileSearch.results}
					isSearching={fileSearch.isSearching}
					error={fileSearch.error}
					onRetry={() => void fileSearch.searchNow(fileSearch.query)}
					contentResults={fileSearch.contentResults}
					isContentSearching={fileSearch.isContentSearching}
					contentSearchSupported={contentSearchSupported}
					onViewFile={props.onViewFile}
					onFileContextMenu={props.onFileContextMenu}
					onClear={closeSearch}
				/>
			) : repoFilter.filterActive && repoFilter.visibleRepos.length === 0 ? (
				<AllReposHiddenNotice onShowAll={repoFilter.showAll} />
			) : displayFiles.length === 0 ? (
				<div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-1.5 px-6 pb-12 text-center text-text-secondary">
					<FolderOpen size={22} className="mb-1 opacity-40" aria-hidden="true" />
					<p className="text-control font-medium text-foreground/80">{t(props.projectId && props.projectRoot ? "drawer.filesEmptyTitle" : "drawer.filesNoProjectTitle")}</p>
					<p className="max-w-[16rem] text-caption leading-5">{t(props.projectId && props.projectRoot ? "drawer.filesEmptyDesc" : "drawer.filesNoProjectDesc")}</p>
				</div>
			) : (
				<>
					{rootWindow.visible.map((node) => (
						<FileTreeNodeRow
							key={fileTreeNodeKey(node)}
							node={node}
							depth={0}
							expandedDirs={props.expandedDirs}
							activeEditorFile={activeEditorFile}
							onToggleDirectory={stableToggleDirectory}
							onRetryDirectory={stableRetryDirectory}
							onFileContextMenu={stableFileContextMenu}
							onOpenFile={stableOpenFile}
							onViewFile={stableViewFile}
							onDropFiles={stableDropFiles}
							onMoveFiles={stableMoveFiles}
							dragOverDir={dragOverDir}
							onDragOverDirChange={setDragOverDir}
							scrollRef={panelRef}
							gitStatusOf={gitStatus.statusOf}
						/>
					))}
					{rootWindow.hasMore && <div ref={rootWindow.sentinelRef} aria-hidden="true" className="h-px shrink-0" />}
				</>
			)}
		</div>
	);
}
