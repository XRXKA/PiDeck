/**
 * 更新服务错误归一化与特定上游错误识别纯函数。
 */

export function toUpdateErrorMessage(error: unknown): string {
	if (error instanceof Error) return error.message;
	// 跨 realm 的 Error（如测试 VM / 某些插件边界）不满足 instanceof，仍优先保留 message。
	if (typeof error === "object" && error !== null && "message" in error) {
		const message = error.message;
		if (typeof message === "string") return message;
	}
	return String(error);
}

/**
 * 识别可静默处理的检查错误，避免本地开发/无上游发布时弹出「检查更新失败」：
 * 1. `No published versions on GitHub` / `ERR_UPDATER_NO_PUBLISHED_VERSIONS`（仓库暂无正式 Release）
 * 2. `Cannot find *.yml in the latest release artifacts`（Release 仅含免安装版/手工资产，未上传 NSIS latest.yml）
 * 3. `更新检查未激活`（开发模式下 electron-updater 未开启 forceDevUpdateConfig，checkForUpdates 返回 null）
 */
export function isSilentUpdateCheckError(error: unknown): boolean {
	if (typeof error === "object" && error !== null && "code" in error && error.code === "ERR_UPDATER_NO_PUBLISHED_VERSIONS") {
		return true;
	}
	const message = typeof error === "string" ? error : toUpdateErrorMessage(error);
	return /No published versions on GitHub/i.test(message) || /ERR_UPDATER_NO_PUBLISHED_VERSIONS/i.test(message) || /Cannot find [^\s]+\.yml in the latest release artifacts/i.test(message) || message.includes("更新检查未激活");
}
