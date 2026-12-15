import { atom } from "jotai";

export type GitToolbarButtonId = "branch" | "refresh" | "commitBox" | "push" | "pull" | "viewMode" | "collapseExpand";

export const GIT_TOOLBAR_BUTTON_IDS: readonly GitToolbarButtonId[] = ["branch", "refresh", "commitBox", "push", "pull", "viewMode", "collapseExpand"];

const STORAGE_KEY = "pideck:git-panel:hidden-toolbar-buttons";
const VALID_IDS = new Set<string>(GIT_TOOLBAR_BUTTON_IDS);

export function readStoredHiddenToolbarButtons(): GitToolbarButtonId[] {
	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		if (!raw) return [];
		const parsed: unknown = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		return parsed.filter((item): item is GitToolbarButtonId => typeof item === "string" && VALID_IDS.has(item));
	} catch {
		return [];
	}
}

export function writeStoredHiddenToolbarButtons(hidden: readonly GitToolbarButtonId[]): void {
	try {
		if (hidden.length === 0) localStorage.removeItem(STORAGE_KEY);
		else localStorage.setItem(STORAGE_KEY, JSON.stringify(hidden));
	} catch {
		// 预览/无存储环境仍允许本次会话内切换。
	}
}

export function toggleGitToolbarButton(hidden: readonly GitToolbarButtonId[], id: GitToolbarButtonId): GitToolbarButtonId[] {
	const set = new Set(hidden);
	if (set.has(id)) set.delete(id);
	else set.add(id);
	return Array.from(set);
}

export function isGitToolbarButtonVisible(hidden: readonly GitToolbarButtonId[], id: GitToolbarButtonId): boolean {
	return !hidden.includes(id);
}

/** 全局同步的 Git 工具栏隐藏按钮列表，多仓库并排时即时联动。 */
export const gitHiddenToolbarButtonsAtom = atom<GitToolbarButtonId[]>(readStoredHiddenToolbarButtons());
