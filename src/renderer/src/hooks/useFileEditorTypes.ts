import type { CommitEntry, GitChangedFile, GitResourceGroupType, Project, ProjectFileAccessScope, ProjectFileTarget, AgentTab } from "../../../shared/types";
import type { WorkspaceContentOpenMode } from "../../../shared/types/settings";
import type { t as i18nT } from "../i18n";
import type { DrawerPanel, SessionModifiedFile } from "../components/app/AppParts";
import type { EditorTabOpenMode } from "../utils/editorTabs";

export interface EditorTab {
	id: string;
	filePath: string;
	fileTarget?: ProjectFileTarget;
	mode: "view" | "diff";
	originalContent: string;
	modifiedContent?: string;
	allowSave: boolean;
	isGitDiff?: boolean;
	isCommitDiff?: boolean;
	gitProjectId?: string;
	tabKey?: string;
	label?: string;
	preserveDrawer?: boolean;
	/** 打开后滚动定位的目标行（1 起，来自 `path:line` 链接位置标记）；
	 * 仅显式携带时写入，普通重复点击不覆盖已有定位。 */
	initialLine?: number;
	/** 项目文件入口的读取授权；随 tab 固化，不能在加载时改读当前焦点项目。 */
	fileAccessScope?: ProjectFileAccessScope;
	lastAccess: number;
}

export interface EditorTabExtraMeta {
	isGitDiff?: boolean;
	isCommitDiff?: boolean;
	gitProjectId?: string;
	displayFilePath?: string;
}

/**
 * 中间栏 Git Diff 的载荷：本机（IPC 取内容）与远端（helper 取内容）共用同一个形状。
 * 远端面板自己取内容后交给 `showGitDiff`，位置/布局规则因此只有一处。
 */
export interface GitDrawerDiff {
	projectId: string;
	target: ProjectFileTarget;
	filePath: string;
	originalContent: string;
	modifiedContent: string;
	label: string;
	isCommitDiff?: boolean;
}

export interface UseFileEditorInput {
	preserveTabsForGit?: boolean;
	activeProjectId: string | undefined;
	activeProjectIdRef: React.MutableRefObject<string | undefined>;
	activeAgent: AgentTab | null;
	activeProject: Project | null;
	drawer: DrawerPanel | null;
	modifiedFiles: SessionModifiedFile[];
	setDrawer: (panel: DrawerPanel | null) => void;
	setDrawerCollapsed: (collapsed: boolean) => void;
	/** 设置中的默认打开方式；每次新打开文件/Diff 时采用 */
	contentOpenMode: WorkspaceContentOpenMode;
	showToast: (message: string, duration?: number) => void;
	/** 读取文件内容的 API；maxBytes 用于编辑器大文件前置拦截（主进程 stat 检查，不传输超限内容） */
	readFileContent: (path: string | ProjectFileTarget, maxBytes?: number, scope?: ProjectFileAccessScope) => Promise<string>;
	/** 读取 Git 原始内容的 API */
	readGitOriginalContent: (target: ProjectFileTarget) => Promise<string>;
	/** 保存文件内容的 API；项目来源的 tab 必须把同一授权 scope 带到写入边界 */
	writeFileContent: (path: string | ProjectFileTarget, content: string, scope?: ProjectFileAccessScope, expectedRevision?: string) => Promise<void>;
	/** 系统打开文件 */
	openFile: (path: string | ProjectFileTarget) => Promise<void>;
	/** 获取 Git 工作区差异 */
	workspaceFileDiff: (
		projectId: string,
		group: GitResourceGroupType,
		target: ProjectFileTarget,
		repoTarget?: ProjectFileTarget,
	) => Promise<{
		path: string;
		target: ProjectFileTarget;
		displayPath: string;
		originalContent: string;
		modifiedContent: string;
	} | null>;
	/** 获取 Git 提交文件差异 */
	commitFileDiff: (
		projectId: string,
		hash: string,
		target: ProjectFileTarget,
		originalTarget?: ProjectFileTarget,
		repoTarget?: ProjectFileTarget,
	) => Promise<{
		path: string;
		target: ProjectFileTarget;
		displayPath: string;
		originalContent: string;
		modifiedContent: string;
	} | null>;
	/** 翻译函数 */
	t: typeof i18nT;
}

export interface UseFileEditorOutput {
	/** 中间栏内容布局：分屏或占满中间栏（不再进侧栏抽屉） */
	editorMode: WorkspaceContentOpenMode;
	toggleEditorMode: () => void;
	editorTabs: EditorTab[];
	activeTabId: string | null;
	activeTab: EditorTab | null;
	editorTabAccessSequenceRef: React.MutableRefObject<number>;
	readEditorFileContent: (path: string | ProjectFileTarget, maxBytes?: number, scope?: ProjectFileAccessScope) => Promise<string>;
	readEditorOriginalContent: (target?: ProjectFileTarget) => Promise<string>;
	saveEditorFileContent: (path: string | ProjectFileTarget, content: string, scope?: ProjectFileAccessScope, expectedRevision?: string) => Promise<void>;
	openEditorTab: (
		path: string | ProjectFileTarget,
		mode: "view" | "diff",
		originalContent?: string,
		modifiedContent?: string,
		allowSave?: boolean,
		tabKey?: string,
		label?: string,
		preserveDrawer?: boolean,
		openMode?: EditorTabOpenMode,
		initialLine?: number,
		fileAccessScope?: ProjectFileAccessScope,
		extraMeta?: EditorTabExtraMeta,
	) => void;
	closeEditorTab: (tabId: string) => void;
	selectEditorTab: (tabId: string) => void;
	/** dirty 翻转上报（Wave 5 关闭保护） */
	markEditorTabDirty: (tabId: string, dirty: boolean) => void;
	isEditorTabDirty: (tabId: string) => boolean;
	dirtyEditorTabIds: ReadonlySet<string>;
	/** 双击预览 Tab → 常驻 */
	promotePreviewEditorTab: (tabId: string) => void;
	/** 只读 tab（项目外文件）由用户显式「转为可编辑」后补上保存能力 */
	allowSaveEditorTab: (tabId: string) => void;
	/** VS Code 式预览 Tab id（斜体）；至多一个 */
	previewEditorTabId: string | null;
	openFilePath: (path: string | ProjectFileTarget) => void;
	/** 单击默认 preview；双击传 permanent。readOnly=true 时不提供保存/自动保存（项目外文件）。远端文件入口用 ProjectFileTarget。 */
	viewFilePath: (path: string | ProjectFileTarget, openMode?: EditorTabOpenMode, initialLine?: number, fileAccessScope?: ProjectFileAccessScope, readOnly?: boolean) => void;
	diffFilePath: (path: string, originalContent?: string, content?: string) => void;
	openWorkspaceFileDiff: (group: GitResourceGroupType, target: ProjectFileTarget, repoTarget?: ProjectFileTarget) => Promise<void>;
	openCommitFileDiff: (commit: CommitEntry, file: GitChangedFile, repoTarget?: ProjectFileTarget) => Promise<void>;
	closeGitDiff: () => void;
	/** 仅取消在途 Git Diff 请求，保留已打开的文档与 Git Diff tab。 */
	dismissGitDiff: () => void;
	gitDiffDisplayMode: WorkspaceContentOpenMode;
	gitDrawerDiff: GitDrawerDiff | null;
	/** 中间栏展示一份 Git Diff（内容可由远端服务提供）；布局取设置内容打开方式。 */
	showGitDiff: (diff: GitDrawerDiff) => void;
	toggleGitDiffDisplayMode: () => void;
	prevDrawerPanelRef: React.MutableRefObject<DrawerPanel | null>;
	clearEditorBack: () => DrawerPanel | null;
	gitDiffRequestSequenceRef: React.MutableRefObject<number>;
}
