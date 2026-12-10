/**
 * 公告源 URL 清单（无服务器拉取模式）—— 主进程与单测共用，禁止 import 运行时层。
 *
 * 只保留 raw.githubusercontent.com 直连：源站权威、内容即文件原文。
 * 弃用历史：jsDelivr（cdn.jsdelivr.net）曾作主源，但其 CDN 缓存最长 24h 且
 * 「成功返回旧快照」不会被感知——新公告会被静默推迟最长一天，手动刷新也绕不过，
 * 故整体移除，不再作 fallback 候选。
 */

import { UPDATE_REPO, UPDATE_REPO_OWNER } from "./updateSources";

/** 公告源文件名（仓库根目录）。 */
export const ANNOUNCEMENT_FILE_NAME = "announcements.json";

/** 公告源分支：main（公告只随主干发布，dev 不承载公告）。 */
export const ANNOUNCEMENT_BRANCH = "main";

/** 公告文件原文 URL（raw.githubusercontent 直连）。 */
export const ANNOUNCEMENT_RAW_URL = `https://raw.githubusercontent.com/${UPDATE_REPO_OWNER}/${UPDATE_REPO}/${ANNOUNCEMENT_BRANCH}/${ANNOUNCEMENT_FILE_NAME}`;
