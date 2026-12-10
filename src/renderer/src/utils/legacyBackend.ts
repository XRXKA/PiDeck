import type { AgentBackend, AppSettings } from "../../../shared/types";

const KNOWN_AGENT_BACKENDS: readonly AgentBackend[] = ["pi", "acp", "imagegen", "videogen"];

/**
 * 历史持久化数据里可能残留已下线的后端标识（旧版写下的未知值）。
 * 读到不认识的标识一律回落 fallback（默认 pi），避免旧配置让会话/设置链路直接崩。
 */
export function normalizeAgentBackend(value: unknown, fallback: AgentBackend = "pi"): AgentBackend {
	return typeof value === "string" && (KNOWN_AGENT_BACKENDS as readonly string[]).includes(value) ? (value as AgentBackend) : fallback;
}

/** 设置对象的兼容层：只纠正 defaultAgentBackend，其余字段（含未来字段）原样保留。 */
export function normalizeLegacySettings(settings: AppSettings): AppSettings {
	const raw: unknown = settings.defaultAgentBackend;
	if (typeof raw !== "string") return settings;
	const normalized = normalizeAgentBackend(raw);
	if (normalized === raw) return settings;
	return { ...settings, defaultAgentBackend: normalized };
}
