/**
 * 用量查询：配置目录选择与 provider 端点解析（从 ConfigManager 原样搬出，方法体未改）。
 *
 * 配置落 ~/.pi/agent；端点解析依赖见 providerUsageHost.ts 的宿主端口。
 */
import type { UsageProbeBackend } from "../../shared/types/providerUsage";
import { getPiAiCatalogIndex } from "../pi/piAiBuiltinCatalog";
import { ProviderUsageCollaborator } from "./providerUsageHost";
import { piBuiltinSnapshotFromCatalog, resolvePiApiKey } from "./piProviderConfig";
import { resolveProviderUsageEndpoint } from "./providerUsageResolver";
import { loadUsageProbeSettings } from "./userUsageProbes";
import type { UsageProbeSettingsLoadResult } from "./userUsageProbes";

/** 用量查询编排的底座：配置目录 + 端点解析。 */
export class ProviderUsageEndpoint extends ProviderUsageCollaborator {
	/** 用量查询配置目录：~/.pi/agent（usage-probes.json 与 pi 侧同构）。 */
	protected usageProbeSettingsDir(_backend: UsageProbeBackend): string {
		return this.configDir;
	}

	/** 供 IPC 保存路径使用：backend 对应的用量查询配置目录。 */
	getUsageProbeConfigDir(backend: UsageProbeBackend = "pi"): string {
		return this.usageProbeSettingsDir(backend);
	}

	/**
	 * 解析 provider 端点，供主进程内其它链路复用（TokenDance 充值取 baseUrl/apiKey）。
	 * 只在本进程内使用，API Key 不回传渲染层；未命中返回 matched=false。
	 */
	async resolveProviderEndpoint(provider: string, backend: UsageProbeBackend = "pi") {
		return this.resolveUsageEndpoint(provider, backend);
	}

	/** 读单 provider 用量配置（pi 侧 usage-probes.json）。 */
	protected async loadUsageSettingsWithFallback(_backend: UsageProbeBackend, provider: string, settingsDir: string): Promise<{ settings: UsageProbeSettingsLoadResult; effectiveDir: string }> {
		const settings = await loadUsageProbeSettings(settingsDir, provider);
		return { settings, effectiveDir: settingsDir };
	}

	/**
	 * 解析 provider 端点（models.json 精确命中 → pi-ai catalog 兜底；API key 不出主进程）。
	 */
	protected async resolveUsageEndpoint(provider: string, _backend: UsageProbeBackend = "pi") {
		const catalog = getPiAiCatalogIndex();
		const lookup = {
			getModelsConfig: () => this.getModelsConfig(),
			getAuthConfig: () => this.getAuthConfig(),
			catalogProvider: (name: string) => piBuiltinSnapshotFromCatalog(name, undefined, catalog),
		};
		return resolveProviderUsageEndpoint(lookup, provider);
	}
}
