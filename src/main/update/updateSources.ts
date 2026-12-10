/**
 * 更新源配置 —— 主进程侧的归一化。
 *
 * 仓库坐标与资产地址在 shared/updateSources.ts；本 fork 只有 GitHub 官方通道，
 * 这里只保留旧配置的读取兜底。
 */

import type { UpdateSourceId } from "../../shared/types/settings";

/**
 * 归一化设置里的更新源 id。
 *
 * 旧 settings.json 可能存着已删除的镜像值（如 "atomgit"），统一按 GitHub 处理，
 * 避免读取侧为历史枚举分支。
 */
export function normalizeUpdateSource(_source: unknown): UpdateSourceId {
	return "github";
}
