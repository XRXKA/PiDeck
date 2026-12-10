/**
 * 仓库文件下载源（内置扩展/内置内容/模型目录/更新日志共用）。
 *
 * 只保留 GitHub raw 直连：`raw.githubusercontent.com` 返回文件原文，
 * 调用方可直接按字节算 sha256 或按文本解析，不再有 base64/JSON 包裹层。
 */

import { UPDATE_REPO, UPDATE_REPO_OWNER } from "../../shared/updateSources";

/** 下载源条目（id 用于错误归因与日志）。 */
export type RepoFileSourceEntry = { id: "github"; url: string };

/** GitHub raw 文件地址（返回文件原文）。路径按段编码，保留分隔斜杠；ref 整体编码。 */
export function gitHubRawFileUrl(filePath: string, ref: string): string {
	const encodedPath = filePath.split("/").map(encodeURIComponent).join("/");
	return `https://raw.githubusercontent.com/${UPDATE_REPO_OWNER}/${UPDATE_REPO}/${encodeURIComponent(ref)}/${encodedPath}`;
}

/** 按下载源顺序返回候选；当前只有 GitHub 一条，保持数组形状便于调用方统一处理失败。 */
export function repoFileSourceEntries(relPath: string, ref: string): RepoFileSourceEntry[] {
	return [{ id: "github", url: gitHubRawFileUrl(relPath, ref) }];
}
