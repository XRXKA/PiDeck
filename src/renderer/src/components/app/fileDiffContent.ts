import type { ProjectFileAccessScope, ProjectFileTarget } from "../../../../shared/types";

/**
 * 可编辑 Diff 的 `modifiedContent` 来自 `GitService.getWorkspaceFileDiff`，
 * 已做展示层行尾归一化（`\r\n` → `\n`）。若磁盘原文归一化后与之一致，
 * 改用磁盘原文作为编辑缓冲与乐观锁基准指纹，避免 Windows CRLF 文件保存时
 * 误报 `PROJECT_FILE_CHANGED` 并防止把 CRLF 写坏成 LF；
 * 若磁盘内容存在真实差异，则保留 `modifiedContent` 继续触发冲突保护。
 */
export function resolveDiffModifiedContent(
	readContent: (path: string | ProjectFileTarget, maxBytes?: number, scope?: ProjectFileAccessScope) => Promise<string>,
	fileAccessPath: string | ProjectFileTarget,
	maxFileSize: number,
	scope: ProjectFileAccessScope | undefined,
	modifiedContent: string | undefined,
	canEditDiff: boolean,
): Promise<string> {
	if (modifiedContent === undefined) return readContent(fileAccessPath, maxFileSize, scope);
	if (!canEditDiff) return Promise.resolve(modifiedContent);
	return readContent(fileAccessPath, maxFileSize, scope)
		.then((diskText) => (diskText.replace(/\r\n/g, "\n") === modifiedContent ? diskText : modifiedContent))
		.catch(() => modifiedContent);
}
