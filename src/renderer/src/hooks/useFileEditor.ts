import { projectFileKey } from "../utils/fileTreeLazy";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSetAtom, useAtomValue } from "jotai";
import { activeEditorFileAtom, fileOpenToolAtom, fileOpenToolByTypeAtom, fileTabOpenModeAtom, gitDiffOpenToolAtom } from "../atoms/app-ui-atoms";
import { resolveFileOpenTool } from "../../../shared/fileOpenTool";
import { openDiffWithBeyondCompare } from "../components/app/beyondCompareAction";
import type { CommitEntry, GitChangedFile, GitResourceGroupType, ProjectFileAccessScope, ProjectFileTarget } from "../../../shared/types";
import type { WorkspaceContentOpenMode } from "../../../shared/types/settings";
import type { DrawerPanel } from "../components/app/AppParts";
import { openPermanentEditorTab, openPreviewEditorTab, promotePreviewEditorTab as nextPreviewAfterPromote, type EditorTabOpenMode } from "../utils/editorTabs";
import { resolveFileLinkPath } from "../utils/filePathLinks";
import { getRendererHomeDir } from "../utils/rendererHomeDir";
import type { EditorTab, EditorTabExtraMeta, GitDrawerDiff, UseFileEditorInput, UseFileEditorOutput } from "./useFileEditorTypes";

export type { GitDrawerDiff, UseFileEditorInput, UseFileEditorOutput };

const EDITOR_TAB_LIMIT = 5;
const EDITOR_TAB_TEXT_BUDGET = 24 * 1024 * 1024;

export function useFileEditor(input: UseFileEditorInput): UseFileEditorOutput {
	const { activeProjectId, activeProjectIdRef, activeAgent, activeProject, drawer, modifiedFiles, setDrawer, setDrawerCollapsed, contentOpenMode, showToast, readFileContent, readGitOriginalContent, writeFileContent, openFile, workspaceFileDiff, commitFileDiff, t } = input;

	const contentOpenModeRef = useRef(contentOpenMode);
	const preserveTabsForGitRef = useRef(input.preserveTabsForGit);
	preserveTabsForGitRef.current = input.preserveTabsForGit;
	contentOpenModeRef.current = contentOpenMode;

	// ---- 中间栏内容布局（split | maximize）----
	const gitDiffOpenTool = useAtomValue(gitDiffOpenToolAtom);
	const gitDiffOpenToolRef = useRef(gitDiffOpenTool);
	gitDiffOpenToolRef.current = gitDiffOpenTool;
	const fileOpenTool = useAtomValue(fileOpenToolAtom);
	const fileOpenToolRef = useRef(fileOpenTool);
	fileOpenToolRef.current = fileOpenTool;
	const fileOpenToolByType = useAtomValue(fileOpenToolByTypeAtom);
	const fileOpenToolByTypeRef = useRef(fileOpenToolByType);
	fileOpenToolByTypeRef.current = fileOpenToolByType;
	const fileTabOpenModeRef = useRef(useAtomValue(fileTabOpenModeAtom));
	fileTabOpenModeRef.current = useAtomValue(fileTabOpenModeAtom);
	const [editorMode, setEditorMode] = useState<WorkspaceContentOpenMode>(contentOpenMode);
	const editorModeRef = useRef<WorkspaceContentOpenMode>(contentOpenMode);
	const toggleEditorMode = useCallback(() => {
		const next: WorkspaceContentOpenMode = editorModeRef.current === "maximize" ? "split" : "maximize";
		editorModeRef.current = next;
		setEditorMode(next);
	}, []);

	// ---- Git diff state（以 diff tab 形式与普通文档 tab 共存）----
	const gitDiffRequestSequenceRef = useRef(0);
	const [gitDiffDisplayMode, setGitDiffDisplayMode] = useState<WorkspaceContentOpenMode>(contentOpenMode);

	const toggleGitDiffDisplayMode = useCallback(() => {
		setGitDiffDisplayMode((mode) => (mode === "maximize" ? "split" : "maximize"));
	}, []);

	useEffect(() => {
		gitDiffRequestSequenceRef.current += 1;
		setGitDiffDisplayMode(contentOpenModeRef.current);
	}, [activeProjectId]);

	// ---- editor tabs ----
	const editorTabAccessSequenceRef = useRef(0);
	const [editorTabs, setEditorTabs] = useState<EditorTab[]>([]);
	// 有未保存改动的 tab id 集合（Wave 5 关闭保护）：FileDiffViewer 的 dirty 翻转上报维护。
	// 用 ref 存真值 + state 只为触发渲染面（tab 黄点/关闭确认取值都走 ref 读最新）。
	const [dirtyEditorTabIds, setDirtyEditorTabIds] = useState<ReadonlySet<string>>(() => new Set());
	const dirtyEditorTabIdsRef = useRef<Set<string>>(new Set());
	const [activeTabId, setActiveTabId] = useState<string | null>(null);
	const activeTabIdRef = useRef<string | null>(null);
	activeTabIdRef.current = activeTabId;
	/** VS Code 式预览 Tab：至多一个；单击打开会替换它 */
	const [previewEditorTabId, setPreviewEditorTabId] = useState<string | null>(null);
	// tabs / preview 同步 ref：openEditorTab/closeEditorTab 需要在 updater 外计算 next——
	// StrictMode 双调用 updater 内的 crypto.randomUUID/setActiveTabId 会产生两个
	// 不同 id，导致 activeTabId 与 editorTabs 不一致 → 首次打开文件空白
	const editorTabsRef = useRef<EditorTab[]>([]);
	editorTabsRef.current = editorTabs;
	const previewEditorTabIdRef = useRef<string | null>(null);
	previewEditorTabIdRef.current = previewEditorTabId;
	const activeTab = useMemo(() => editorTabs.find((t) => t.id === activeTabId) ?? null, [editorTabs, activeTabId]);
	const gitDrawerDiff: GitDrawerDiff | null = useMemo(() => {
		if (!activeTab?.isGitDiff || !activeTab.gitProjectId) return null;
		return {
			projectId: activeTab.gitProjectId,
			target: activeTab.fileTarget as ProjectFileTarget,
			filePath: activeTab.filePath,
			originalContent: activeTab.originalContent,
			modifiedContent: activeTab.modifiedContent ?? "",
			label: activeTab.label ?? activeTab.filePath,
			isCommitDiff: activeTab.isCommitDiff,
		};
	}, [activeTab]);
	// 活跃文件路径同步到 atom：文件抽屉树行高亮「当前预览/编辑中的文件」（含预览 tab），
	// tab 全关时回写 null 让高亮消失。见 activeEditorFileAtom 注释。
	const setActiveEditorFile = useSetAtom(activeEditorFileAtom);
	useEffect(() => {
		// 身份优先用项目作用域键（W1）：tab 有 fileTarget 时它就是与位置无关的身份，
		// 树行判活跃只用这一种；没有 target 的 tab（从 chip / Git 面板直接打开）仍回落到 filePath。
		const target = activeTab?.fileTarget;
		setActiveEditorFile(target === undefined ? (activeTab?.filePath ?? null) : projectFileKey(target));
	}, [activeTab, setActiveEditorFile]);

	/** 仅取消尚未返回结果的 Git Diff 请求，保留已打开的 Git Diff 与文档 tab。 */
	const dismissGitDiffOnly = useCallback(() => {
		gitDiffRequestSequenceRef.current += 1;
	}, []);

	// ---- IO callbacks ----
	const readEditorFileContent = useCallback((path: string | ProjectFileTarget, maxBytes?: number, scope?: ProjectFileAccessScope) => readFileContent(path, maxBytes, scope), [readFileContent]);
	const readEditorOriginalContent = useCallback((target?: ProjectFileTarget) => (target ? readGitOriginalContent(target) : Promise.resolve("")), [readGitOriginalContent]);
	const saveEditorFileContent = useCallback((path: string | ProjectFileTarget, content: string, scope?: ProjectFileAccessScope, expectedRevision?: string) => writeFileContent(path, content, scope, expectedRevision), [writeFileContent]);

	// ---- tab management helpers ----
	const editorTabTextBytes = (tab: EditorTab) => (tab.originalContent.length + (tab.modifiedContent?.length ?? 0)) * 2;

	const trimEditorTabs = (tabs: EditorTab[], protectedId: string) => {
		const next = [...tabs];
		let textBytes = next.reduce((sum, tab) => sum + editorTabTextBytes(tab), 0);
		while (next.length > 1 && (next.length > EDITOR_TAB_LIMIT || textBytes > EDITOR_TAB_TEXT_BUDGET)) {
			const candidates = next.filter((tab) => tab.id !== protectedId && !dirtyEditorTabIdsRef.current.has(tab.id));
			if (candidates.length === 0) break;
			const oldest = candidates.reduce((left, right) => (left.lastAccess <= right.lastAccess ? left : right));
			const index = next.findIndex((tab) => tab.id === oldest.id);
			const [removed] = next.splice(index, 1);
			if (removed) textBytes -= editorTabTextBytes(removed);
		}
		return next;
	};

	const openEditorTab = useCallback(
		(
			path: string | ProjectFileTarget,
			mode: "view" | "diff",
			originalContent?: string,
			modifiedContent?: string,
			allowSave = true,
			tabKey?: string,
			label?: string,
			preserveDrawer = false,
			openMode: EditorTabOpenMode = "permanent",
			initialLine?: number,
			fileAccessScope?: ProjectFileAccessScope,
			extraMeta?: EditorTabExtraMeta,
		) => {
			const fileTarget = typeof path === "string" ? undefined : path;
			const filePath = extraMeta?.displayFilePath ?? (typeof path === "string" ? path : path.relativePath);
			// updater 纯化：StrictMode 双调用下，updater 内 crypto.randomUUID/嵌套
			// setState 会产生两个不同 id → activeTabId 与 editorTabs 不一致 → 首次空白。
			// 改为在闭包内读同步 ref 计算 next，setState 传值（幂等，双调用安全）
			// 预览/常驻名单由 editorTabs 纯策略决定；内容字段再写回 active tab。
			const prev = editorTabsRef.current;
			const previewId = previewEditorTabIdRef.current;
			const candidate: EditorTab = {
				id: crypto.randomUUID(),
				filePath,
				fileTarget,
				mode,
				originalContent: originalContent ?? "",
				modifiedContent,
				allowSave,
				isGitDiff: extraMeta?.isGitDiff,
				isCommitDiff: extraMeta?.isCommitDiff,
				gitProjectId: extraMeta?.gitProjectId,
				tabKey,
				label,
				preserveDrawer,
				...(initialLine !== undefined ? { initialLine } : {}),
				fileAccessScope,
				lastAccess: ++editorTabAccessSequenceRef.current,
			};
			const strategy = openMode === "preview" ? openPreviewEditorTab(prev, previewId, candidate) : openPermanentEditorTab(prev, previewId, candidate);

			let nextTabs = strategy.tabs.map((tab) =>
				tab.id === strategy.activeId
					? {
							...tab,
							filePath,
							mode,
							originalContent: originalContent ?? "",
							modifiedContent,
							allowSave,
							isGitDiff: extraMeta?.isGitDiff,
							isCommitDiff: extraMeta?.isCommitDiff,
							gitProjectId: extraMeta?.gitProjectId,
							tabKey,
							label,
							preserveDrawer,
							...(initialLine !== undefined ? { initialLine } : {}),
							fileTarget,
							fileAccessScope,
							lastAccess: candidate.lastAccess,
						}
					: tab,
			);
			nextTabs = trimEditorTabs(nextTabs, strategy.activeId);
			// trim 可能挤掉预览 Tab；预览 id 必须以仍在列表中的为准
			const nextPreview = strategy.previewId && nextTabs.some((tab) => tab.id === strategy.previewId) ? strategy.previewId : null;

			setEditorTabs(nextTabs);
			setActiveTabId(strategy.activeId);
			setPreviewEditorTabId(nextPreview);
		},
		[],
	);

	/**
	 * 在中间栏以常驻 diff tab 展示一份 Git Diff。与普通文档 tab 共存，互不关闭、互不隐藏。
	 * 本机与远端同一条出口：打开 Git Diff 时默认占满中间栏，切回普通文档时仍保持文档自己的布局。
	 */
	const showGitDiff = useCallback(
		(diff: GitDrawerDiff) => {
			const mode: WorkspaceContentOpenMode = "maximize";
			setGitDiffDisplayMode(mode);
			const targetIdentity = diff.target?.relativePath ?? diff.filePath;
			const tabKey = diff.isCommitDiff ? `git-diff:commit:${diff.projectId}:${targetIdentity}:${diff.label ?? ""}` : `git-diff:workspace:${diff.projectId}:${targetIdentity}:${diff.label ?? ""}`;
			openEditorTab(diff.target ?? diff.filePath, "diff", diff.originalContent, diff.modifiedContent, !diff.isCommitDiff, tabKey, diff.label, false, "permanent", undefined, undefined, {
				isGitDiff: true,
				isCommitDiff: diff.isCommitDiff,
				gitProjectId: diff.projectId,
				displayFilePath: diff.filePath,
			});
		},
		[openEditorTab],
	);

	/**
	 * 只读 tab「转为可编辑」：只读用 allowSave=false 表达，这里只在用户显式确认后
	 * 把它翻成 true，FileDiffViewer 才会挂上自动保存与 Ctrl+S。
	 * 只改目标 tab，不碰 scope——项目外文件仍然没有 projectId 边界，与打开时一致。
	 */
	const allowSaveEditorTab = useCallback((tabId: string) => {
		const prev = editorTabsRef.current;
		const target = prev.find((tab) => tab.id === tabId);
		if (!target || target.allowSave || target.isCommitDiff || target.isGitDiff) return;
		setEditorTabs(prev.map((tab) => (tab.id === tabId ? { ...tab, allowSave: true } : tab)));
	}, []);

	/** dirty 翻转上报（Wave 5）：只登记/摘除集合成员，真值留在 FileDiffViewer。 */
	const markEditorTabDirty = useCallback((tabId: string, dirty: boolean) => {
		const prev = dirtyEditorTabIdsRef.current;
		const has = prev.has(tabId);
		if (dirty === has) return;
		const next = new Set(prev);
		if (dirty) next.add(tabId);
		else next.delete(tabId);
		dirtyEditorTabIdsRef.current = next;
		setDirtyEditorTabIds(next);
	}, []);

	const isEditorTabDirty = useCallback((tabId: string) => dirtyEditorTabIdsRef.current.has(tabId), []);

	const closeEditorTab = useCallback(
		(tabId: string) => {
			// updater 纯化（同上）：副作用移出
			const prev = editorTabsRef.current;
			const idx = prev.findIndex((t) => t.id === tabId);
			if (idx < 0) return;
			const next = prev.filter((t) => t.id !== tabId);
			if (dirtyEditorTabIdsRef.current.has(tabId)) markEditorTabDirty(tabId, false);
			setEditorTabs(next);
			setPreviewEditorTabId((current) => (current === tabId ? null : current));
			if (next.length === 0) {
				setActiveTabId(null);
				setPreviewEditorTabId(null);
				// 关闭最后一个 tab 后复位为设置默认布局，避免残留 maximize
				editorModeRef.current = contentOpenModeRef.current;
				setEditorMode(contentOpenModeRef.current);
				setGitDiffDisplayMode(contentOpenModeRef.current);
			} else if (tabId === activeTabIdRef.current) {
				const neighborIdx = Math.min(idx, next.length - 1);
				setActiveTabId(next[neighborIdx].id);
			}
		},
		[markEditorTabDirty],
	);

	/** 关闭当前激活的 Git Diff tab，保留所有已打开的文档 tab 与其它 diff tab。 */
	const closeGitDiff = useCallback(() => {
		gitDiffRequestSequenceRef.current += 1;
		const active = editorTabsRef.current.find((tab) => tab.id === activeTabIdRef.current);
		if (active?.isGitDiff) {
			closeEditorTab(active.id);
		}
	}, [closeEditorTab]);

	const selectEditorTab = useCallback((tabId: string) => {
		setEditorTabs((current) => current.map((tab) => (tab.id === tabId ? { ...tab, lastAccess: ++editorTabAccessSequenceRef.current } : tab)));
		setActiveTabId(tabId);
	}, []);

	/** 双击预览 Tab → 常驻（清 preview 标记） */
	const promotePreviewEditorTab = useCallback((tabId: string) => {
		setPreviewEditorTabId((current) => nextPreviewAfterPromote(current, tabId));
	}, []);

	// ---- drawer panel restore ref ----
	const prevDrawerPanelRef = useRef<DrawerPanel | null>(null);

	const clearEditorBack = useCallback(() => {
		const prev = prevDrawerPanelRef.current;
		prevDrawerPanelRef.current = null;
		setActiveTabId(null);
		setEditorTabs([]);
		setPreviewEditorTabId(null);
		return prev;
	}, []);

	// 注意：不要在 tab 清空时自动 setDrawer(null)。编辑器 rail 仍是活动栏入口，
	// 空 tab 时由 DrawerSurface 渲染空状态引导；阅读面已迁到中间栏 ContentHost。

	// ---- file actions ----
	const openFilePath = useCallback(
		(path: string | ProjectFileTarget) => {
			const displayPath = typeof path === "string" ? path : path.relativePath;
			// `~/x` 先展开成家目录绝对路径（issue #426），否则编辑器 / 文件面板会拿到字面 `~` 路径
			const resolvedPath = typeof path === "string" ? resolveFileLinkPath(path, activeAgent?.cwd ?? activeProject?.path, undefined, getRendererHomeDir()) : path;
			if (!resolvedPath) {
				showToast(t("app.fileLinkCannotResolve", { path: displayPath }));
				return;
			}
			void openFile(resolvedPath).catch((error) => {
				showToast(
					t("app.openFileFailed", {
						error: error instanceof Error ? error.message : String(error),
					}),
				);
			});
		},
		[activeAgent?.cwd, activeProject?.path, openFile, showToast, t],
	);

	const viewFilePath = useCallback(
		(path: string | ProjectFileTarget, openMode?: EditorTabOpenMode, initialLine?: number, fileAccessScope?: ProjectFileAccessScope, readOnly = false) => {
			const isRemoteProject = Boolean(activeProject && "locator" in activeProject && activeProject.locator.kind === "ssh");
			const targetPath = typeof path === "string" ? path : path.relativePath;
			if (!isRemoteProject && resolveFileOpenTool(targetPath, fileOpenToolByTypeRef.current, fileOpenToolRef.current) === "system") {
				openFilePath(path);
				return;
			}
			// 取消在途 Git Diff 请求，保留已打开的文档与 Git Diff tab
			dismissGitDiffOnly();
			const resolvedOpenMode = openMode ?? fileTabOpenModeRef.current ?? "permanent";
			openEditorTab(path, "view", undefined, undefined, !readOnly, undefined, undefined, false, resolvedOpenMode, initialLine, fileAccessScope);
			const mode = contentOpenModeRef.current;
			editorModeRef.current = mode;
			setEditorMode(mode);
			// 阅读面进中间栏；抽屉保持文件树导航，不再切到 editor 面板
			prevDrawerPanelRef.current = drawer;
		},
		[activeProject, drawer, openEditorTab, openFilePath, dismissGitDiffOnly],
	);

	const diffFilePath = useCallback(
		(path: string, originalContent?: string, content?: string) => {
			const modified = modifiedFiles.find((f) => f.path === path);
			const resolvedOriginal = originalContent ?? modified?.originalContent ?? "";
			const resolvedModified = content ?? modified?.content ?? undefined;
			dismissGitDiffOnly();
			const mode = contentOpenModeRef.current;
			editorModeRef.current = mode;
			setEditorMode(mode);
			// Diff 来自明确意图（消息/工具），按常驻打开，避免被下次单击预览挤掉
			openEditorTab(path, "diff", resolvedOriginal, resolvedModified, true, undefined, undefined, false, "permanent");
		},
		[modifiedFiles, dismissGitDiffOnly, openEditorTab],
	);

	const openWorkspaceFileDiffFn = useCallback(
		async (group: GitResourceGroupType, target: ProjectFileTarget, repoTarget?: ProjectFileTarget) => {
			if (!activeProjectId) return;
			const projectId = activeProjectId;
			const request = ++gitDiffRequestSequenceRef.current;
			try {
				// repoPath 来自 Git 侧栏当前选中仓库；缺省仍读项目根，兼容单仓。
				const diff = await workspaceFileDiff(projectId, group, target, repoTarget);
				if (activeProjectIdRef.current !== projectId || request !== gitDiffRequestSequenceRef.current) return;
				if (!diff) {
					showToast(t("git.workspaceDiffUnavailable"));
					return;
				}
				const fileName = diff.displayPath.split(/[/\\]/).pop() ?? diff.displayPath;
				if (gitDiffOpenToolRef.current === "beyond-compare") {
					openDiffWithBeyondCompare({
						fileName,
						filePath: diff.path,
						fileTarget: diff.target,
						originalContent: diff.originalContent,
						modifiedContent: diff.modifiedContent,
					});
					return;
				}
				const groupLabel = group === "index" ? t("git.stagedChanges") : group === "merge" ? t("git.mergeChanges") : t("git.changes");
				showGitDiff({
					projectId,
					target: diff.target,
					filePath: diff.path,
					originalContent: diff.originalContent,
					modifiedContent: diff.modifiedContent,
					label: `${fileName} (${groupLabel})`,
				});
			} catch (error) {
				if (activeProjectIdRef.current === projectId && request === gitDiffRequestSequenceRef.current) {
					showToast(error instanceof Error ? error.message : String(error));
				}
			}
		},
		[activeProjectId, activeProjectIdRef, workspaceFileDiff, showToast, t, showGitDiff],
	);

	const openCommitFileDiffFn = useCallback(
		async (commit: CommitEntry, file: GitChangedFile, repoTarget?: ProjectFileTarget) => {
			if (!activeProjectId) return;
			const projectId = activeProjectId;
			const request = ++gitDiffRequestSequenceRef.current;
			try {
				const diff = await commitFileDiff(projectId, commit.hash, file.target, file.originalTarget, repoTarget);
				if (activeProjectIdRef.current !== projectId || request !== gitDiffRequestSequenceRef.current) return;
				if (!diff) {
					showToast(t("git.fileDiffUnavailable"));
					return;
				}
				const fileName = diff.displayPath.split(/[/\\]/).pop() ?? diff.displayPath;
				if (gitDiffOpenToolRef.current === "beyond-compare") {
					openDiffWithBeyondCompare({
						fileName,
						filePath: diff.path,
						originalContent: diff.originalContent,
						modifiedContent: diff.modifiedContent,
					});
					return;
				}
				showGitDiff({
					projectId,
					target: diff.target,
					filePath: diff.path,
					originalContent: diff.originalContent,
					modifiedContent: diff.modifiedContent,
					label: `${fileName} (${commit.shortHash})`,
					isCommitDiff: true,
				});
			} catch (error) {
				if (activeProjectIdRef.current === projectId && request === gitDiffRequestSequenceRef.current) {
					showToast(error instanceof Error ? error.message : String(error));
				}
			}
		},
		[activeProjectId, activeProjectIdRef, commitFileDiff, showToast, t, showGitDiff],
	);

	return {
		editorMode,
		toggleEditorMode,
		editorTabs,
		activeTabId,
		activeTab,
		editorTabAccessSequenceRef,
		readEditorFileContent,
		readEditorOriginalContent,
		saveEditorFileContent,
		openEditorTab,
		closeEditorTab,
		selectEditorTab,
		markEditorTabDirty,
		isEditorTabDirty,
		dirtyEditorTabIds,
		promotePreviewEditorTab,
		allowSaveEditorTab,
		previewEditorTabId,
		openFilePath,
		viewFilePath,
		diffFilePath,
		openWorkspaceFileDiff: openWorkspaceFileDiffFn,
		openCommitFileDiff: openCommitFileDiffFn,
		showGitDiff,
		closeGitDiff,
		dismissGitDiff: dismissGitDiffOnly,
		gitDiffDisplayMode,
		gitDrawerDiff,
		toggleGitDiffDisplayMode,
		gitDiffRequestSequenceRef,
		prevDrawerPanelRef,
		clearEditorBack,
	};
}
