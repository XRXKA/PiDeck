import type { BrowserWindow } from "electron";
import type { ImageSessionStore } from "../../imagegen/ImageSessionStore";
import type { VideoSessionStore } from "../../videogen/VideoSessionStore";
import type { AcpAgentManager } from "../../acp/AcpAgentManager";
import type { AgentProfileStore } from "../../agents/AgentProfileStore";
import { registerSessionIpc } from "../../ipc/sessionIpc";
import { registerGtdIpc } from "../../ipc/gtdIpc";
import type { SessionIndexService } from "../../sessions/SessionIndexService";
import type { SessionScanner } from "../../sessions/SessionScanner";
import type { SshSessionLocator } from "../../../shared/projectLocation";
import type { RemoteSessionArchive } from "../../remote/RemoteSessionArchive";
import type { RemoteSessionDelete } from "../../remote/RemoteSessionDelete";
import type { SessionSearchResult } from "../../../shared/types/session";

type SessionIpcDeps = Parameters<typeof registerSessionIpc>[0];

/**
 * sessions 域 IPC 装配（自 index.ts 的 registerIpc 逐段外移，行为零变化）。
 *
 * ctx 只承载该段真正用到的实例与闭包：模块级单例按值传入（均在 registerIpc 之前完成单次赋值，
 * 读的是同一实例）；会在启动后续被替换的绑定（mainWindow / sessionIndexService）
 * 走 getter，保证闭包里读到的是当前值。调用顺序与搬迁前完全一致。
 */
// `emitLiveSnapshot` 由本段就地组合，其余 deps 一律由 ctx 提供。
export interface SessionsStackContext extends Omit<SessionIpcDeps, "emitLiveSnapshot"> {
	readonly acpAgentManager: AcpAgentManager;
	readonly agentProfileStore: AgentProfileStore | null;
	readonly getMainWindow: () => BrowserWindow | null;
	readonly getSessionIndexService: () => SessionIndexService | null;
	readonly imageSessionStore: ImageSessionStore;
	readonly mainCopy: SessionIpcDeps["mainCopy"];
	readonly notifyCatalogRefreshed: (projectIds: Iterable<string>) => void;
	readonly projectPathsForContentSearch: () => string[];
	readonly remoteSessionArchive: RemoteSessionArchive | undefined;
	readonly remoteSessionDelete: RemoteSessionDelete | undefined;
	readonly sessionMessageSearchInFile: (sessionPath: string, query: string) => Promise<SessionSearchResult | null>;
	readonly videoSessionStore: VideoSessionStore;
	readonly wslSessionScannerFor: (identity: { distro: string; user: string }) => Promise<SessionScanner>;
}

export function registerSessionsStack(ctx: SessionsStackContext): void {
	const {
		acpAgentManager,
		agentManager,
		agentProfileStore,
		appLogger,
		claudeSessionImporter,
		codebuddySessionImporter,
		codexSessionImporter,
		configManager,
		copyCatalogSession,
		createAnonymousSession,
		cursorSessionImporter,
		directorySessionImporter,
		emitReplacementState,
		emitSessionActivating,
		emitSessionActivationCancelled,
		emitSessionActivationFailed,
		emitSessionRuntimeDetach,
		emitSessionRuntimeEvent,
		exportCatalogSessionHtml,
		exportRemoteCatalogSessionHtml,
		getMainWindow,
		getSessionIndexService,
		imageSessionStore,
		mainCopy,
		kimiSessionImporter,
		kimiWorkSessionImporter,
		minimaxSessionImporter,
		notifyCatalogRefreshed,
		openCodeSessionImporter,
		projectPathsForContentSearch,
		projectStore,
		qoderSessionImporter,
		readCatalogSessionReferenceMessages,
		readRemoteSessionHistoryPage,
		remoteSessionArchive,
		remoteSessionDelete,
		replaceAgentSession,
		sessionCatalog,
		sessionForkCommands,
		sessionMessageSearchInFile,
		sessionRuntimeCoordinator,
		sessionScanner,
		settingsStore,
		stopSessionRuntime,
		terminalManager,
		validationCatalogModels,
		videoSessionStore,
		visibleSessions,
		workbuddySessionImporter,
		wslSessionScannerFor,
		zcodeSessionImporter,
	} = ctx;

	registerSessionIpc({
		projectStore,
		settingsStore,
		sessionScanner,
		resolveWslSessionScanner: (identity) => wslSessionScannerFor(identity),
		sessionCatalog,
		// 会话 ↔ 智能体绑定：绑定的会话每次发送注入角色设定（pi 隐藏 agentMessage，
		// acp 退化为可见前缀，由 sessionIpc 的 composeAgentInstruction 统一组合）。
		resolveSessionAgentInstruction: (sessionId) => agentProfileStore?.getBoundAgent(sessionId)?.systemPrompt,
		sessionRuntimeCoordinator,
		agentManager,
		configManager,
		codexSessionImporter,
		claudeSessionImporter,
		qoderSessionImporter,
		openCodeSessionImporter,
		zcodeSessionImporter,
		workbuddySessionImporter,
		codebuddySessionImporter,
		cursorSessionImporter,
		kimiSessionImporter,
		kimiWorkSessionImporter,
		minimaxSessionImporter,
		directorySessionImporter,
		appLogger,
		terminalManager,
		mainCopy: mainCopy as (key: string, params?: Record<string, string | number>) => string,
		getMainWindow,
		visibleSessions,
		// live 补帧按 agentId 路由到 pi 运行时的流式缓冲，未知 id no-op。
		emitLiveSnapshot: (agentId) => {
			agentManager.emitLiveSnapshot(agentId);
		},
		emitSessionRuntimeEvent,
		emitSessionRuntimeDetach,
		emitSessionActivating,
		emitSessionActivationFailed,
		emitSessionActivationCancelled,
		createAnonymousSession,
		stopSessionRuntime,
		emitReplacementState,
		readCatalogSessionReferenceMessages,
		// 无 pi 会话文件（纯生图草稿）历史读取回退：ImageSession 独立存储
		readImageSessionMessages: (sessionId) => imageSessionStore.readMessages(sessionId),
		readRemoteSessionHistoryPage,
		// videogen 后端会话历史回退：VideoSession 独立存储（同生图策略）
		readVideoSessionMessages: (sessionId) => videoSessionStore.readMessages(sessionId),
		copyCatalogSession,
		exportCatalogSessionHtml,
		exportRemoteCatalogSessionHtml,
		archiveRemoteSession: remoteSessionArchive ? (input: { hostId: string; locator: SshSessionLocator }) => remoteSessionArchive.moveIntoArchive(input) : undefined,
		unarchiveRemoteSession: remoteSessionArchive
			? async (input: { hostId: string; originalPath: string; archivedPath: string }) => {
					await remoteSessionArchive.moveBack(input);
				}
			: undefined,
		deleteArchivedRemoteSession: remoteSessionDelete ? (input: { hostId: string; archivedPath: string }) => remoteSessionDelete.deleteArchived(input) : undefined,
		replaceAgentSession,
		// 模型存在性校验数据源：与模型选择器同源（capability 快照 ∪ CLI 缓存），否则
		// auth 渠道模型被判为不存在并静默换成配置默认模型（issue #340）。
		validationCatalogModels,
		// fork/clone 统一命令层：重发/编辑 fork 化（mutationFork/branchMode）与 Web HTTP 同源
		sessionForkCommands,
		// 跨会话正文搜索适配闭包：roots 解析（全局根 + 全局 settings sessionDir + 各项目
		// 项目级 sessionDir）+ sidecar 调用；搜索前先增量 refresh（stat 全目录毫秒级）保证
		// 新会话可搜；任何失败返回 null，渲染层回退标题过滤，搜索入口永不报错。未就绪
		// （冷启动首建索引/预热中）直接降级，不把渲染层请求挂到 boot 结束（首建可达数十秒）；
		// refresh 失败但进程仍活着时继续用现有索引搜一次（transient 失败不该让本次搜索静默无内容）。
		sessionContentSearch: async (query) => {
			const sessionIndexService = getSessionIndexService();
			if (!sessionIndexService) return null;
			const roots = await sessionScanner.resolveContentSearchRoots(projectPathsForContentSearch());
			if (roots.length === 0) return null;
			if (!sessionIndexService.isReady(roots)) {
				// 本次降级标题过滤，但后台必须有人建索引：首次安装/roots 刚变更时
				// 没有别处会预热，否则内容搜索会一直空着（就绪后下一次输入自然生效）
				sessionIndexService.warmup(roots);
				return null;
			}
			const refreshed = await sessionIndexService.refresh(roots);
			if (!refreshed.ok && !sessionIndexService.isReady(roots)) return null;
			const result = await sessionIndexService.search(roots, query);
			return result.ok ? result.value : null;
		},
		// 会话内查找（Ctrl+Shift+F / 会话头部放大镜）：只扫一个会话文件、命中按时间线
		// 返回。降级口径收口在 sessionMessageSearchInFile（与 Web 搜索弹层共用）。
		sessionMessageSearch: async (sessionPath, query) => {
			return sessionMessageSearchInFile(sessionPath, query);
		},
		// ACP 异步读口：runtime 投影 → 内存快照 → 磁盘归档逐级回退（sessionIpc 的
		// readAcpMessages 依赖已按 Promise 契约声明）。归档读失败内部降级空数组。
		readAcpMessages: (acpSessionId) => acpAgentManager.readMessagesWithArchive(acpSessionId),
	});
	// GTD 分诊账本（#546）：与会话文件无关的本地意图账本，通道独立于会话 IPC。
	registerGtdIpc();
}
