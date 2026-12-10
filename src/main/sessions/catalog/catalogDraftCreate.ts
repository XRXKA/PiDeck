import { randomUUID } from "node:crypto";
import type { AgentBackend, SessionChannel, SessionEnvironment, SessionModelPreference, SessionSource } from "../../../shared/types";
import type { SessionCatalogContext, SessionCatalogEntry, SessionTitleOrigin } from "../SessionCatalog";
import { type CatalogMutation, cloneEntry, cloneModelPreference } from "./catalogEntryProjection";

/** createDraft 的宿主持有面：身份上下文与写事务入口。 */
export type DraftCreateHost = {
	readonly identityContext: SessionCatalogContext;
	enqueueMutation<T>(mutate: CatalogMutation<T>): Promise<T>;
};

export type CreateDraftInput = {
	projectId: string;
	title: string;
	environment: SessionEnvironment;
	/** 第 12 步：WSL 项目按自己的档案记录身份；缺省时回退 identityContext（兼容旧调用）。 */
	wslDistro?: string;
	wslUser?: string;
	source?: SessionSource;
	backend?: AgentBackend;
	model?: SessionModelPreference;
	thinkingLevel?: string;
	permissionPreset?: string;
	/**
	 * Fresh drafts remain eligible for their first PiDeck automatic or JSONL title,
	 * even when the provisional UI label is not literally "Untitled". Callers that
	 * import an already named external session must opt in to final ownership with
	 * titleOrigin: "manual".
	 */
	titleOrigin?: SessionTitleOrigin;
	/** agent 预设（会话「模式」）草稿期预选。 */
	agentPreset?: string;
	/** ACP 工具预选（AcpToolConfig.id）：backend=acp 草稿期选哪个 CLI。 */
	acpToolId?: string;
	/**
	 * 外部连接渠道（微信/飞书桥建的会话）。与 titleOrigin 独立：渠道只决定标志，
	 * 标题所有权由 titleOrigin 决定（IM 桥想要自动命名就不要传 titleOrigin）。
	 */
	channel?: SessionChannel;
	/** 侧边任务会话（右侧抽屉「侧边任务」面板持有）：与 channel 一样只是归属标志，不改变会话身份与运行时语义。 */
	sideTask?: boolean;
	/**
	 * fork 产物标记（pi fork/clone 新建条目的身份元数据；也可来自文件头探测）。
	 * (fork) 标题后缀已写进标题本身，这里只保留「是不是 fork 出来的会话」供列表/导航判断。
	 */
	forked?: boolean;
};

export async function createCatalogDraft(host: DraftCreateHost, input: CreateDraftInput): Promise<SessionCatalogEntry> {
	const entry = await host.enqueueMutation((entries) => {
		const now = Date.now();
		const nextEntry: SessionCatalogEntry = {
			id: randomUUID(),
			projectId: input.projectId,
			title: input.title,
			// 纯草稿留一次领取机会：只有显式声明标题所有权才锁标题。
			titleLocked: input.titleOrigin !== undefined,
			titleOrigin: input.titleOrigin,
			source: input.source ?? "pi",
			environment: input.environment,
			channel: input.channel,
			// 只落 true：false 与缺省同义，不写进存档省得 JSON 里堆噪声字段
			sideTask: input.sideTask ? true : undefined,
			forked: input.forked ? true : undefined,
			backend: input.backend,
			// 第 12 步：显式身份优先；旧调用没有时仍回退全局上下文。
			wslDistro: input.environment === "wsl" ? (input.wslDistro ?? host.identityContext.wslDistro) : undefined,
			wslUser: input.environment === "wsl" ? (input.wslUser ?? host.identityContext.wslUser) : undefined,
			status: "draft",
			model: cloneModelPreference(input.model),
			thinkingLevel: input.thinkingLevel,
			permissionPreset: input.permissionPreset,
			agentPreset: input.agentPreset,
			acpToolId: input.acpToolId,
			createdAt: now,
			updatedAt: now,
		};
		entries.push(nextEntry);
		return { value: cloneEntry(nextEntry), changed: true };
	});
	return entry;
}
