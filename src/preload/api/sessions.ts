/**
 * preload sessions 域：会话：目录/运行时/导入面与用量统计。
 *
 * 组装口 `src/preload/index.ts` 只做 spread；方法体 / 参数名 / 通道引用与拆分前逐字一致。
 */
import { ipcRenderer } from "electron";
import { ipcChannels } from "../../shared/ipc";
import { subscribe } from "./ipcHelpers";
import type { GtdLedger, GtdStatePatch } from "../../shared/types/gtd";
import type {
	AgentRuntimeState,
	AvailableModel,
	ChatMessage,
	CreateAnonymousSessionInput,
	CreateAnonymousSessionResult,
	CreateSessionDraftInput,
	ImageContent,
	ModelListReport,
	PiCommand,
	ResolveLaunchDefaultsInput,
	ResolvedLaunchDefaults,
	RewindCheckpointPage,
	RewindCheckpointPageParams,
	RewindRestoreResult,
	RewindRestoreScope,
	RuntimePromptTemplate,
	SendSessionPromptInput,
	SendSessionPromptResult,
	SessionBranchTree,
	SessionCommandResult,
	SessionFactsResult,
	SessionOutlineSnapshot,
	SessionRecord,
	SessionRuntimeEvent,
	SessionRuntimeInfo,
	SessionRuntimeModelSelection,
	SessionRuntimeReplacement,
	SessionRuntimeTarget,
	SessionSearchResult,
	SessionSummary,
	SessionTargetedValue,
	SessionUiResponseInput,
	UpdateSessionRecordInput,
} from "../../shared/types";
import type { SessionSharePrepareInput, SessionSharePreview, SessionShareResult } from "../../shared/types/sessionExport";

export const sessionsApi = {
	sessions: {
		list: (projectId?: string) => ipcRenderer.invoke(ipcChannels.sessionsList, projectId) as Promise<SessionSummary[]>,
		/** 跨会话正文搜索（Go sidecar）；null = 不可用（未构建/boot 中/失败），调用方回退标题过滤。 */
		searchContent: (query: string) => ipcRenderer.invoke(ipcChannels.sessionsSearchContent, query) as Promise<SessionSearchResult | null>,
		/** 会话内查找（Ctrl/Cmd+Shift+F）：sessionId = SessionRecord.id，主进程按会话索引检索。 */
		searchInSession: (sessionId: string, query: string) => ipcRenderer.invoke(ipcChannels.sessionsSearchInSession, sessionId, query) as Promise<SessionSearchResult | null>,
		listCatalog: (projectId: string, options?: { scan?: boolean }) => ipcRenderer.invoke(ipcChannels.sessionsCatalogList, projectId, options) as Promise<SessionRecord[]>,
		/** 后台扫描完成推送：目录缓存已合并，监听方应以 scan:false 重新拉取。返回退订函数。 */
		onCatalogRefreshed: (listener: (input: { projectId: string }) => void) => {
			const handler = (_event: unknown, payload: { projectId: string }) => listener(payload);
			ipcRenderer.on(ipcChannels.sessionsCatalogRefreshed, handler);
			return () => {
				ipcRenderer.removeListener(ipcChannels.sessionsCatalogRefreshed, handler);
			};
		},
		createDraft: (input: CreateSessionDraftInput) => ipcRenderer.invoke(ipcChannels.sessionsCatalogCreateDraft, input) as Promise<SessionRecord>,
		/** 按当前 pi 配置解析默认启动偏好（引导页预选展示用，与 createDraft 缺省同源）。 */
		resolveLaunchDefaults: (input: ResolveLaunchDefaultsInput = {}) => ipcRenderer.invoke(ipcChannels.sessionsResolveLaunchDefaults, input) as Promise<ResolvedLaunchDefaults>,
		createAnonymous: (input: CreateAnonymousSessionInput) => ipcRenderer.invoke(ipcChannels.sessionsCreateAnonymous, input) as Promise<CreateAnonymousSessionResult>,
		updateRecord: (sessionId: string, patch: UpdateSessionRecordInput) => ipcRenderer.invoke(ipcChannels.sessionsCatalogUpdate, sessionId, patch) as Promise<SessionRecord>,
		/** GTD 分诊账本（#546）：读取全量意图水位；分桶由渲染层用 shared/gtdProjection 实时算。 */
		gtdState: () => ipcRenderer.invoke(ipcChannels.gtdStateGet) as Promise<GtdLedger>,
		/** GTD 分诊账本：写入单个会话的水位；字段 null = 清除（撤销结清 / 取消稍后提醒）。 */
		gtdPatch: (sessionId: string, patch: GtdStatePatch) => ipcRenderer.invoke(ipcChannels.gtdStatePatch, sessionId, patch) as Promise<GtdLedger>,
		deleteRecord: (sessionId: string) => ipcRenderer.invoke(ipcChannels.sessionsCatalogDelete, sessionId) as Promise<boolean>,
		/** 归档会话（移入 .pideck-archive/ 并从目录移除）；运行中的会话会抛错 */
		archiveRecord: (sessionId: string) => ipcRenderer.invoke(ipcChannels.sessionsCatalogArchive, sessionId) as Promise<boolean>,
		/** 恢复归档会话（移回原路径并重新入目录） */
		unarchiveRecord: (archivedPath: string) => ipcRenderer.invoke(ipcChannels.sessionsCatalogUnarchive, archivedPath) as Promise<boolean>,
		/** 恢复**远端**归档会话（按本机 catalog 会话 id；远端文件由主进程按归档索引移回原位） */
		unarchiveRemoteRecord: (sessionId: string) => ipcRenderer.invoke(ipcChannels.sessionsCatalogUnarchiveRemote, sessionId) as Promise<boolean>,
		/** 列出已归档会话（恢复 UI 用；带归档前原始路径供按项目归属过滤） */
		listArchived: () => ipcRenderer.invoke(ipcChannels.sessionsCatalogListArchived) as Promise<import("../../shared/types").ArchivedPiSession[]>,
		/** 永久删除已归档会话（归档文件移入系统回收站并移出索引；不可恢复） */
		deleteArchivedRecord: (archivedPath: string) => ipcRenderer.invoke(ipcChannels.sessionsCatalogDeleteArchived, archivedPath) as Promise<boolean>,
		/**
		 * 请求永久删除**远端归档会话**的数据（Phase 5）：只传本机 catalog 会话 id，远端路径永不过 IPC。
		 * 返回一次性确认 requestId；真正删除要再调用 answerDeleteArchivedRemoteRecord(approve)。
		 */
		deleteArchivedRemoteRecord: (sessionId: string) => ipcRenderer.invoke(ipcChannels.sessionsCatalogDeleteArchivedRemote, sessionId) as Promise<import("../../shared/types").RemoteArchivedSessionDeleteRequestResult>,
		/** 回答上面的一次性确认；只有 approve 才执行不可恢复的远端删除。 */
		answerDeleteArchivedRemoteRecord: (requestId: string, choice: "approve" | "deny") => ipcRenderer.invoke(ipcChannels.sessionsCatalogAnswerDeleteArchivedRemote, requestId, choice) as Promise<import("../../shared/types").RemoteArchivedSessionDeleteAnswerResult>,
		readRecordMessages: (sessionId: string) => ipcRenderer.invoke(ipcChannels.sessionsCatalogReadMessages, sessionId) as Promise<import("../../shared/types").ChatMessage[]>,
		readRecordMessagePage: (sessionId: string, before?: number, pageSize?: number, options?: { beforeEntryId?: string; includeBeforeEntry?: boolean; afterEntryId?: string }) =>
			ipcRenderer.invoke(ipcChannels.sessionsCatalogReadMessagePage, sessionId, before, pageSize, options) as Promise<import("../../shared/types").SessionMessagePage>,
		/** 无 runtime 时直接改 JSONL（编辑）。运行中必须先停 Agent。 */
		editCatalogMessage: (sessionId: string, messageId: string, newText: string, entryId?: string) => ipcRenderer.invoke(ipcChannels.sessionsCatalogEditMessage, sessionId, messageId, newText, entryId) as Promise<SessionCommandResult<void>>,
		/** 原地移除单图：只传快照，main 在文件锁内校验目标；运行中必须先停。 */
		removeCatalogMessageImage: (sessionId: string, messageId: string, imageTarget: import("../../shared/types").SessionMessageImageTarget, entryId?: string) => ipcRenderer.invoke(ipcChannels.sessionsCatalogRemoveMessageImage, sessionId, messageId, imageTarget, entryId) as Promise<SessionCommandResult<void>>,
		/** 无 runtime 时直接改 JSONL（删除）。运行中必须先停 Agent。 */
		deleteCatalogMessage: (sessionId: string, messageId: string, entryId?: string) => ipcRenderer.invoke(ipcChannels.sessionsCatalogDeleteMessage, sessionId, messageId, entryId) as Promise<SessionCommandResult<void>>,
		/** 无 runtime 时截断 JSONL 供重发。运行中必须先停 Agent。 */
		prepareCatalogResend: (sessionId: string, messageId: string, entryId?: string) => ipcRenderer.invoke(ipcChannels.sessionsCatalogPrepareResend, sessionId, messageId, entryId) as Promise<SessionCommandResult<{ text: string; images?: ImageContent[] }>>,
		/** 会话 JSONL 过程事件（session/model/thinking/custom），轨迹复盘用。 */
		readProcessEvents: (sessionId: string) => ipcRenderer.invoke(ipcChannels.sessionsCatalogReadProcessEvents, sessionId) as Promise<SessionFactsResult>,
		readOutline: (sessionId: string, limit?: number) => ipcRenderer.invoke(ipcChannels.sessionsCatalogReadOutline, sessionId, limit) as Promise<SessionOutlineSnapshot>,
		/** 按需读取单条消息完整文本（工具结果截断后的「查看完整输出」）。
		 *  sessionId 用于运行期绑定不可用时的历史会话文件回退（_viewer 投影）。 */
		readMessageFullText: (sessionId: string | undefined, agentId: string, messageId: string, entryId?: string) => ipcRenderer.invoke(ipcChannels.sessionsCatalogReadMessageFullText, sessionId, agentId, messageId, entryId) as Promise<{ text: string }>,
		readReferenceMessages: (sessionId: string) => ipcRenderer.invoke(ipcChannels.sessionsCatalogReadReferenceMessages, sessionId) as Promise<Array<{ role: string; content: string; timestamp: number }>>,
		copyRecord: (sessionId: string) =>
			ipcRenderer.invoke(ipcChannels.sessionsCatalogCopy, sessionId) as Promise<{
				cancelled?: boolean;
				targetSessionId?: string;
			}>,
		/** truncated=true 表示只导出了部分历史，UI 必须如实告知。 */
		exportRecordHtml: (sessionId: string) => ipcRenderer.invoke(ipcChannels.sessionsCatalogExportHtml, sessionId) as Promise<{ path: string; truncated?: boolean }>,
		prepareShareExport: (input: SessionSharePrepareInput) => ipcRenderer.invoke(ipcChannels.sessionsSharePrepare, input) as Promise<SessionShareResult<SessionSharePreview>>,
		saveShareExport: (previewId: string) => ipcRenderer.invoke(ipcChannels.sessionsShareSave, previewId) as Promise<SessionShareResult<{ path: string }>>,
		releaseShareExport: (previewId: string) => ipcRenderer.invoke(ipcChannels.sessionsShareRelease, previewId) as Promise<void>,
		/** pi-subagents 扩展子代理列表（record + 子会话回填）。 */
		listSessionSubagents: (sessionId: string) => ipcRenderer.invoke(ipcChannels.sessionsListSubagents, sessionId) as Promise<import("../../shared/types").PiSubagentEntry[]>,
		/** 会话级 todo 快照（pi-deck-todo custom 条目重建，历史会话任务 tab）。 */
		listSessionTodo: (sessionId: string) => ipcRenderer.invoke(ipcChannels.sessionsListSessionTodo, sessionId) as Promise<import("../../shared/types").SessionTodoSnapshot | undefined>,
		/**
		 * 会话级模型目录（按 location 分流）：远端会话由它自己那台远端 pi 回答，
		 * 本机会话与 projects:list-models-report 同源。force = 手动刷新（仅本机分支生效）。
		 * projectId 是可选的兜底：没有真实会话身份的入口（小窗新建/自动化编辑器）用它判远端项目。
		 */
		listModels: (sessionId: string, force?: boolean, projectId?: string) => ipcRenderer.invoke(ipcChannels.sessionsListModels, sessionId, force, projectId) as Promise<import("../../shared/types").ModelListReport>,
		sendPrompt: (input: SendSessionPromptInput) => ipcRenderer.invoke(ipcChannels.sessionsSendPrompt, input) as Promise<SendSessionPromptResult>,
		sendUiResponse: (input: SessionUiResponseInput) => ipcRenderer.invoke(ipcChannels.sessionsUiResponse, input) as Promise<void>,
		onRuntimeEvent: (callback: (event: SessionRuntimeEvent) => void) => subscribe(ipcChannels.sessionsRuntimeEvent, callback),
		listRuntimes: () => ipcRenderer.invoke(ipcChannels.sessionsRuntimeList) as Promise<SessionRuntimeInfo[]>,
		activateRuntime: (sessionId: string) => ipcRenderer.invoke(ipcChannels.sessionsRuntimeActivate, sessionId) as Promise<SessionCommandResult<SessionRuntimeInfo>> /** 汇报当前聚焦的会话（主进程据此决定非聚焦会话的 Ask 桌面通知） */,
		setFocusedSession: (sessionId?: string) => ipcRenderer.invoke(ipcChannels.sessionsSetFocusedSession, sessionId) as Promise<void>,
		/** 汇报主窗口实际挂载的聊天栏（当前 + 分屏）；主进程据此裁剪后台会话的 live 流。 */
		setVisibleSessions: (sessionIds: string[]) => ipcRenderer.invoke(ipcChannels.sessionsSetVisibleSessions, sessionIds) as Promise<void>,
		stopRuntime: (target: SessionRuntimeTarget) => ipcRenderer.invoke(ipcChannels.sessionsRuntimeStop, target) as Promise<SessionCommandResult<SessionRuntimeTarget>>,
		abortRuntime: (target: SessionRuntimeTarget) => ipcRenderer.invoke(ipcChannels.sessionsRuntimeAbort, target) as Promise<SessionCommandResult<SessionTargetedValue<void>>>,
		restartRuntime: (target: SessionRuntimeTarget) => ipcRenderer.invoke(ipcChannels.sessionsRuntimeRestart, target) as Promise<SessionCommandResult<SessionRuntimeReplacement>>,
		compactRuntime: (target: SessionRuntimeTarget, prompt?: string) => ipcRenderer.invoke(ipcChannels.sessionsRuntimeCompact, target, prompt) as Promise<SessionCommandResult<SessionTargetedValue<AgentRuntimeState>>>,
		getRuntimeState: (target: SessionRuntimeTarget) => ipcRenderer.invoke(ipcChannels.sessionsRuntimeState, target) as Promise<SessionCommandResult<SessionTargetedValue<AgentRuntimeState>>>,
		listRuntimeCommands: (target: SessionRuntimeTarget) => ipcRenderer.invoke(ipcChannels.sessionsRuntimeCommands, target) as Promise<SessionCommandResult<SessionTargetedValue<PiCommand[]>>>,
		listRuntimePromptTemplates: (target: SessionRuntimeTarget) => ipcRenderer.invoke(ipcChannels.sessionsRuntimePromptTemplates, target) as Promise<SessionCommandResult<SessionTargetedValue<RuntimePromptTemplate[]>>>,
		/** 热重载 pi 扩展/技能/提示词；返回刷新后的命令表。 */
		reloadResources: (target: SessionRuntimeTarget) => ipcRenderer.invoke(ipcChannels.sessionsRuntimeReloadResources, target) as Promise<SessionCommandResult<SessionTargetedValue<PiCommand[]>>>,
		/** 草稿会话命令预览（pi standby 进程只读查询；不可用/非 pi 返回 null）。 */
		draftCommands: (projectId: string) => ipcRenderer.invoke(ipcChannels.sessionsDraftCommands, projectId) as Promise<PiCommand[] | null>,
		draftPromptTemplates: (projectId: string) => ipcRenderer.invoke(ipcChannels.sessionsDraftPromptTemplates, projectId) as Promise<RuntimePromptTemplate[] | null>,
		/** 运行中 Agent 快照里的模型；不在此列表 = 新加配置，切过去要重启。 */
		listRuntimeModels: (target: SessionRuntimeTarget) => ipcRenderer.invoke(ipcChannels.sessionsRuntimeListModels, target) as Promise<SessionCommandResult<SessionTargetedValue<AvailableModel[]>>>,
		/** Pi 当前模型支持的 thinking levels；旧 Pi/非 Pi 后端返回 undefined，渲染层回退静态列表。 */
		listRuntimeThinkingLevels: (target: SessionRuntimeTarget) => ipcRenderer.invoke(ipcChannels.sessionsRuntimeThinkingLevels, target) as Promise<SessionCommandResult<SessionTargetedValue<string[] | undefined>>>,
		exportRuntimeHtml: (target: SessionRuntimeTarget) => ipcRenderer.invoke(ipcChannels.sessionsRuntimeExportHtml, target) as Promise<SessionCommandResult<SessionTargetedValue<unknown>>>,
		editRuntimeMessage: (target: SessionRuntimeTarget, messageId: string, newText: string) => ipcRenderer.invoke(ipcChannels.sessionsRuntimeEditMessage, target, messageId, newText) as Promise<SessionCommandResult<SessionTargetedValue<void>>>,
		deleteRuntimeMessage: (target: SessionRuntimeTarget, messageId: string) => ipcRenderer.invoke(ipcChannels.sessionsRuntimeDeleteMessage, target, messageId) as Promise<SessionCommandResult<SessionTargetedValue<void>>>,
		listRewindCheckpoints: (target: SessionRuntimeTarget, params?: RewindCheckpointPageParams) => ipcRenderer.invoke(ipcChannels.sessionsRewindList, target, params) as Promise<SessionCommandResult<SessionTargetedValue<RewindCheckpointPage>>>,
		getRewindCheckpointDiff: (target: SessionRuntimeTarget, checkpointId: string) => ipcRenderer.invoke(ipcChannels.sessionsRewindDiff, target, checkpointId) as Promise<SessionCommandResult<SessionTargetedValue<string>>>,
		restoreRewindCheckpoint: (target: SessionRuntimeTarget, checkpointId: string, scope: RewindRestoreScope) => ipcRenderer.invoke(ipcChannels.sessionsRewindRestore, target, checkpointId, scope) as Promise<SessionCommandResult<SessionTargetedValue<RewindRestoreResult>>>,
		/** 会话分支树（只读文件索引；非 pi 后端返回 null）。 */
		getBranchTree: (sessionId: string) => ipcRenderer.invoke(ipcChannels.sessionsGetBranchTree, sessionId) as Promise<SessionBranchTree | null>,
		prepareRuntimeResend: (target: SessionRuntimeTarget, messageId: string) =>
			ipcRenderer.invoke(ipcChannels.sessionsRuntimePrepareResend, target, messageId) as Promise<
				SessionCommandResult<
					SessionTargetedValue<{
						text: string;
						images?: ImageContent[];
					}>
				>
			>,
		setRuntimeModel: (target: SessionRuntimeTarget, provider: string, modelId: string, modelName?: string) => ipcRenderer.invoke(ipcChannels.sessionsRuntimeSetModel, target, provider, modelId, modelName) as Promise<SessionCommandResult<SessionTargetedValue<SessionRuntimeModelSelection>>>,
		setRuntimeThinking: (target: SessionRuntimeTarget, level: string) => ipcRenderer.invoke(ipcChannels.sessionsRuntimeSetThinking, target, level) as Promise<SessionCommandResult<SessionTargetedValue<{ thinkingLevel: string }>>>,
		setRuntimePermission: (target: SessionRuntimeTarget, preset: string) => ipcRenderer.invoke(ipcChannels.sessionsRuntimeSetPermission, target, preset) as Promise<SessionCommandResult<SessionTargetedValue<AgentRuntimeState>>>,
		cloneRuntime: (target: SessionRuntimeTarget) =>
			ipcRenderer.invoke(ipcChannels.sessionsRuntimeClone, target) as Promise<
				SessionCommandResult<{
					cancelled?: boolean;
					targetSessionId?: string;
					[key: string]: unknown;
				}>
			>,
		/** 列出可 fork 的用户消息 entryId，用于 meta.entryId 缺失时的正文回退匹配。 */
		getRuntimeForkMessages: (target: SessionRuntimeTarget) => ipcRenderer.invoke(ipcChannels.sessionsRuntimeGetForkMessages, target) as Promise<SessionCommandResult<SessionTargetedValue<Array<{ entryId: string; text: string }>>>>,
		/** 从指定 entryId fork 新会话（pi /fork），成功后会替换当前 runtime 绑定。
		 *  options.mutationFork：重发/编辑 fork 化重试——子会话继承原标题且旧会话打 supersededBy 从列表隐藏。 */
		forkRuntimeSession: (target: SessionRuntimeTarget, entryId: string, options?: { mutationFork?: boolean; branchMode?: boolean }) =>
			ipcRenderer.invoke(ipcChannels.sessionsRuntimeFork, target, entryId, options) as Promise<
				SessionCommandResult<{
					cancelled?: boolean;
					text?: string;
					targetSessionId?: string;
					[key: string]: unknown;
				}>
			>,
	},
	usageStats: {
		detect: () => ipcRenderer.invoke(ipcChannels.usageStatsDetect) as Promise<import("../../shared/types").UsageStatsDetectResult>,
		refresh: () => ipcRenderer.invoke(ipcChannels.usageStatsRefresh) as Promise<import("../../shared/types").UsageStatsRefreshResult>,
		get: () => ipcRenderer.invoke(ipcChannels.usageStatsGet) as Promise<import("../../shared/types").UsageAggregated>,
	},
};
