/**
 * pi models.json 供应商配置工具（纯函数，无 IO）。
 *
 * - `mergePiProvider`：把一份「目录权威」的供应商快照 upsert 进 models.json 视图；
 * - `resolvePiApiKey`：按 provider 内联 key → auth.json → OAuth access token 的顺序取凭据；
 * - `isSafeProviderName`：供应商名校验（落盘/拼接路径前必须过）；
 * - `piBuiltinSnapshotFromCatalog`：models.json 无条目、只有 auth 凭据时，从 pi-ai 内置目录
 *   合成一份快照供用量/余额查询使用。
 */
import type { PiAuthItem, PiModelItem, PiProviderConfig } from "./ConfigManager";

export type PiProviderSnapshot = {
	name: string;
	baseUrl?: string;
	api?: string;
	apiKey?: string;
	headers?: Record<string, string>;
	/** 该 provider 需要写入的 compat 子集（只覆盖这里给出的键）。 */
	compat?: Record<string, unknown>;
	models: PiModelItem[];
	/** 快照由 pi-ai 内置目录合成（端点/模型行是默认值，不是用户覆盖）。 */
	catalogOnly?: boolean;
};

/** compat 对象原样取出（保留 pi 侧自定义键，如 thinkingFormat）；非法值退化为空对象。 */
function asCompatRecord(value: unknown): Record<string, unknown> {
	if (!value || typeof value !== "object" || Array.isArray(value)) return {};
	return { ...(value as Record<string, unknown>) };
}

export function isSafeProviderName(name: unknown): name is string {
	return typeof name === "string" && name.trim().length > 0 && name.trim().length <= 80 && !/[\\/]/.test(name) && !name.includes("..");
}

export function resolvePiApiKey(provider: PiProviderConfig | undefined, auth: PiAuthItem | undefined): string | undefined {
	const inline = typeof provider?.apiKey === "string" ? provider.apiKey.trim() : "";
	if (inline) return inline;
	const fromAuth = typeof auth?.key === "string" ? auth.key.trim() : "";
	if (fromAuth) return fromAuth;
	// OAuth 凭据（type:"oauth"，Codex/xAI/Copilot 等消费者订阅）：access token 就是 pi
	// 会话里实际使用的凭据，用量/余额端点接受同一 Bearer token。放在最后兜底，避免
	// 覆盖有显式 key 的 provider；凭据不完整（无 access）时返回 undefined，由上层快速失败。
	if (auth && typeof auth === "object" && auth.type === "oauth") {
		const access = typeof auth.access === "string" ? auth.access.trim() : "";
		if (access) return access;
	}
	return undefined;
}

/**
 * pi-ai catalog 里一个 provider 的模型条目视图（防跨层强依赖，只取构造快照需要的字段）。
 */
export type PiBuiltinCatalogView = {
	byProviderId: Map<
		string,
		Map<
			string,
			{
				id: string;
				name?: string;
				contextWindow?: number;
				maxTokens?: number;
				reasoning?: boolean;
				input?: string[];
				api?: string;
				baseUrl?: string;
			}
		>
	>;
};

/**
 * 从 pi-ai catalog 构造某个内置 provider 的快照（auth.json 里只有 key、
 * models.json 无条目时的兜底数据源）。取该 provider 的 catalog 模型清单，
 * 端点/api 取首个条目的值（catalog 内同 provider 模型条目通常一致）。
 * catalog 无该 provider / 无可用模型时返回 undefined。
 */
export function piBuiltinSnapshotFromCatalog(name: string, apiKey: string | undefined, catalog: PiBuiltinCatalogView): PiProviderSnapshot | undefined {
	const inner = catalog.byProviderId.get(name);
	if (!inner || inner.size === 0) return undefined;
	const entries = [...inner.values()];
	const first = entries[0];
	if (!first) return undefined;
	const models: PiModelItem[] = [];
	for (const entry of entries) {
		const row: PiModelItem = { id: entry.id.trim() };
		if (typeof entry.name === "string" && entry.name.trim()) row.name = entry.name.trim();
		if (entry.contextWindow != null) row.contextWindow = entry.contextWindow;
		if (entry.maxTokens != null) row.maxTokens = entry.maxTokens;
		if (entry.reasoning === true) row.reasoning = true;
		if (entry.input && entry.input.length > 0) row.input = entry.input;
		models.push(row);
	}
	return {
		name: name.trim(),
		baseUrl: typeof first.baseUrl === "string" ? first.baseUrl.trim() : undefined,
		api: typeof first.api === "string" ? first.api.trim() : "openai-completions",
		apiKey: apiKey?.trim() || undefined,
		models,
		catalogOnly: true,
	};
}

export function mergePiProvider(
	models: { providers: Record<string, PiProviderConfig> },
	auth: Record<string, PiAuthItem>,
	snapshot: PiProviderSnapshot,
): {
	models: { providers: Record<string, PiProviderConfig> };
	auth: Record<string, PiAuthItem>;
} {
	const existing = models.providers[snapshot.name];
	const mergedCompat = snapshot.compat ? { ...asCompatRecord(existing?.compat), ...snapshot.compat } : undefined;
	const nextModels = {
		providers: {
			...models.providers,
			[snapshot.name]: {
				...(existing ?? { models: [] }),
				baseUrl: snapshot.baseUrl,
				api: snapshot.api,
				models: snapshot.models,
				...(snapshot.headers ? { headers: snapshot.headers } : {}),
				...(mergedCompat ? { compat: mergedCompat } : {}),
			},
		},
	};
	// 密钥内联写进 models.json：ModelsTab 编辑器只读/写 provider.apiKey，不读 auth.json。
	if (snapshot.apiKey) {
		nextModels.providers[snapshot.name] = {
			...nextModels.providers[snapshot.name],
			apiKey: snapshot.apiKey,
		};
	}
	return { models: nextModels, auth: { ...auth } };
}
