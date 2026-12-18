import { atom } from "jotai";

export type FilesToolbarButtonId = "issueFilter" | "repoFilter" | "sort" | "compactPackages" | "search" | "openFolder" | "refresh" | "revealActiveFile" | "collapseAll";

export const FILES_TOOLBAR_BUTTON_IDS: readonly FilesToolbarButtonId[] = ["issueFilter", "repoFilter", "sort", "compactPackages", "search", "openFolder", "refresh", "revealActiveFile", "collapseAll"];

const STORAGE_KEY = "pideck:files-panel:hidden-toolbar-buttons";
const VALID_IDS = new Set<string>(FILES_TOOLBAR_BUTTON_IDS);

/** 读取持久化的文件视图工具栏隐藏模块列表，过滤无效键。 */
export function readStoredHiddenFilesToolbarButtons(): FilesToolbarButtonId[] {
	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		if (!raw) return [];
		const parsed: unknown = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		return parsed.filter((item): item is FilesToolbarButtonId => typeof item === "string" && VALID_IDS.has(item));
	} catch {
		return [];
	}
}

/** 持久化文件视图工具栏隐藏模块列表。 */
export function writeStoredHiddenFilesToolbarButtons(hidden: readonly FilesToolbarButtonId[]): void {
	try {
		if (hidden.length === 0) localStorage.removeItem(STORAGE_KEY);
		else localStorage.setItem(STORAGE_KEY, JSON.stringify(hidden));
	} catch {
		// 预览/无存储环境仍允许本次会话内切换。
	}
}

/** 切换单个文件视图工具栏模块的显示状态。 */
export function toggleFilesToolbarButton(hidden: readonly FilesToolbarButtonId[], id: FilesToolbarButtonId): FilesToolbarButtonId[] {
	const set = new Set(hidden);
	if (set.has(id)) set.delete(id);
	else set.add(id);
	return Array.from(set);
}

/** 判断指定文件视图工具栏模块当前是否可见。 */
export function isFilesToolbarButtonVisible(hidden: readonly FilesToolbarButtonId[], id: FilesToolbarButtonId): boolean {
	return !hidden.includes(id);
}

/** 全局同步的文件视图工具栏隐藏模块列表。 */
export const filesHiddenToolbarButtonsAtom = atom<FilesToolbarButtonId[]>(readStoredHiddenFilesToolbarButtons());
