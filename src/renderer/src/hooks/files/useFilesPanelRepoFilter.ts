import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { GitBranchInfo, GitRepoInfo } from "../../../../shared/types";
import { desktopApi } from "../../desktopApi";
import { extractRepoIssueKey } from "../../components/workspace/gitRepoVisibility";
import { useGitRepoVisibility } from "../../components/workspace/GitRepoVisibilityBar";
import { resolveActiveFileRelativeDir } from "../../utils/fileTreeRepoFilter";
import { useGitRepoScope } from "../useGitRepoScope";

const EMPTY_BRANCH_INFO: GitBranchInfo = { current: null, branches: [] };
const localRepoKey = (repo: GitRepoInfo) => repo.relativePath;

/**
 * 文件面板的多仓库 / Worktree 发现与按 Issue / 仓库筛选状态：
 * 复用源代码管理的 `useGitRepoScope`（含窗口聚焦自动重扫）与 `useGitRepoVisibility`。
 */
export function useFilesPanelRepoFilter(projectId: string | undefined, _fileTreeContentRevision: number) {
	const listRepos = useCallback((id: string) => desktopApi.git.listRepos(id), []);
	const scope = useGitRepoScope({ projectId, listRepos });
	const [gitInfoByRepoPath, setGitInfoByRepoPath] = useState<Record<string, GitBranchInfo>>({});

	useEffect(() => {
		if (!projectId || !scope.hasMultipleRepos) {
			setGitInfoByRepoPath((current) => (Object.keys(current).length === 0 ? current : {}));
			return;
		}
		let cancelled = false;
		void Promise.all(
			scope.repos.map(async (repo): Promise<readonly [string, GitBranchInfo]> => {
				try {
					return [repo.relativePath, await desktopApi.git.branches(projectId, repo.target)];
				} catch {
					return [repo.relativePath, EMPTY_BRANCH_INFO];
				}
			}),
		).then((entries) => {
			if (cancelled) return;
			const next = Object.fromEntries(entries);
			setGitInfoByRepoPath((current) => (JSON.stringify(current) === JSON.stringify(next) ? current : next));
		});
		return () => {
			cancelled = true;
		};
	}, [projectId, scope.hasMultipleRepos, scope.repos]);

	const resolveRepoIssue = useCallback(
		(repo: GitRepoInfo) =>
			extractRepoIssueKey({
				key: repo.relativePath,
				label: repo.name,
				branch: gitInfoByRepoPath[repo.relativePath]?.current,
			}),
		[gitInfoByRepoPath],
	);

	const visibility = useGitRepoVisibility(`files:${projectId ?? ""}`, scope.repos, localRepoKey, resolveRepoIssue);
	const filterActive = scope.hasMultipleRepos && (visibility.hiddenKeys.length > 0 || visibility.selectedIssue !== null);

	const repoBarItems = useMemo(
		() =>
			scope.repos.map((repo) => ({
				key: repo.relativePath,
				label: repo.relativePath === "" ? repo.name : repo.relativePath,
				issueKey: resolveRepoIssue(repo),
			})),
		[scope.repos, resolveRepoIssue],
	);

	const visibleRepoPaths = useMemo(() => visibility.visibleRepos.map((repo) => repo.relativePath), [visibility.visibleRepos]);
	const visibleSet = useMemo(() => new Set(visibleRepoPaths), [visibleRepoPaths]);
	const hiddenRepoPaths = useMemo(() => scope.repos.filter((repo) => !visibleSet.has(repo.relativePath)).map((repo) => repo.relativePath), [scope.repos, visibleSet]);

	return {
		hasMultipleRepos: scope.hasMultipleRepos,
		refreshRepos: scope.refreshRepos,
		refreshingRepos: scope.refreshingRepos,
		filterActive,
		repoBarItems,
		visibleRepoPaths,
		hiddenRepoPaths,
		...visibility,
	};
}

/** 同步展开并滚动定位到当前激活的编辑器文件；同时在筛选开启时展开可见仓库路径。 */
export function useFilesPanelActiveSync(options: {
	visible?: boolean;
	hasFiles?: boolean;
	activeEditorFile: string | null;
	projectRoot?: string;
	searchOpen: boolean;
	panelRef: RefObject<HTMLDivElement | null>;
	onRevealDirectory?: (relativeDir: string) => Promise<void> | void;
	filterActive: boolean;
	visibleRepoPaths: readonly string[];
}) {
	const { visible = true, hasFiles = true, activeEditorFile, projectRoot, searchOpen, panelRef, onRevealDirectory, filterActive, visibleRepoPaths } = options;
	const onRevealDirectoryRef = useRef(onRevealDirectory);
	onRevealDirectoryRef.current = onRevealDirectory;
	const activeRelativeDir = useMemo(() => resolveActiveFileRelativeDir(activeEditorFile, projectRoot), [activeEditorFile, projectRoot]);
	const revealActiveFile = useCallback(async () => {
		if (activeRelativeDir === null || searchOpen) return;
		if (activeRelativeDir !== "" && onRevealDirectoryRef.current) await onRevealDirectoryRef.current(activeRelativeDir);
		setTimeout(() => {
			requestAnimationFrame(() => {
				panelRef.current?.querySelector<HTMLElement>('[data-active-file="true"]')?.scrollIntoView({ block: "nearest", behavior: "smooth" });
			});
		}, 40);
	}, [activeRelativeDir, searchOpen, panelRef]);

	const lastRevealedFileRef = useRef<string | null>(null);
	useEffect(() => {
		if (!visible || !hasFiles || searchOpen) {
			lastRevealedFileRef.current = null;
			return;
		}
		if (!activeEditorFile || activeRelativeDir === null) return;
		if (lastRevealedFileRef.current === activeEditorFile) return;
		lastRevealedFileRef.current = activeEditorFile;
		void revealActiveFile();
	}, [visible, hasFiles, activeEditorFile, activeRelativeDir, searchOpen, revealActiveFile]);

	const lastRevealedFilterKeyRef = useRef<string>("");
	const filterKey = filterActive ? visibleRepoPaths.join("\0") : "";
	useEffect(() => {
		if (!filterActive || !onRevealDirectoryRef.current) {
			lastRevealedFilterKeyRef.current = "";
			return;
		}
		if (lastRevealedFilterKeyRef.current === filterKey) return;
		lastRevealedFilterKeyRef.current = filterKey;
		for (const repoPath of visibleRepoPaths) {
			if (repoPath !== "") void onRevealDirectoryRef.current(repoPath);
		}
	}, [filterActive, filterKey, visibleRepoPaths]);

	return { canRevealActiveFile: activeRelativeDir !== null && !searchOpen, revealActiveFile };
}
