/**
 * 更新源共享契约 —— 主进程与渲染层共用，禁止 import 运行时层。
 *
 * 仓库坐标与 GitHub Release 资产地址的唯一事实来源。本 fork 只从
 * github.com/XRXKA/PiDeck 取更新与资产，不再维护国内镜像通道。
 */

/**
 * 更新所指向的 GitHub 仓库坐标（唯一事实来源，main/update/releaseRepo.ts 直接复用）。
 *
 * 仓库已由 pi-desktop 更名为 PiDeck：旧名只能靠 GitHub 改名重定向工作，一旦重定向失效
 * （旧名被回收/被他人注册）更新检查会直接 404，禁止再回填旧名。
 */
export const UPDATE_REPO_OWNER = "XRXKA";
export const UPDATE_REPO = "PiDeck";

/** generic feed 的固定路径段：GitHub 把 `releases/latest/download/<asset>` 302 到当前最新 release。 */
export const RELEASES_LATEST_DOWNLOAD_PATH = "/releases/latest/download";

/** GitHub Release 仓库根路径，例如 `https://github.com/XRXKA/PiDeck`。 */
export function gitHubReleasesBase(): string {
	return `https://github.com/${UPDATE_REPO_OWNER}/${UPDATE_REPO}`;
}

/** GitHub latest 资产根路径，例如 `https://github.com/XRXKA/PiDeck/releases/latest/download`。 */
export function gitHubLatestDownloadBase(): string {
	return `${gitHubReleasesBase()}${RELEASES_LATEST_DOWNLOAD_PATH}`;
}
