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
 * 识别 electron-updater 的「仓库暂无已发布版本」错误（本地/Fork 无正式 Release 时常见）。
 * 既匹配字符串（onError 回调只传 message），也匹配 Error.code（checkForUpdates reject 保留原对象）。
 */
export function isNoPublishedVersionsError(error: unknown): boolean {
	if (typeof error === "object" && error !== null && "code" in error && error.code === "ERR_UPDATER_NO_PUBLISHED_VERSIONS") {
		return true;
	}
	const message = typeof error === "string" ? error : toUpdateErrorMessage(error);
	return /No published versions on GitHub/i.test(message) || /ERR_UPDATER_NO_PUBLISHED_VERSIONS/i.test(message);
}
