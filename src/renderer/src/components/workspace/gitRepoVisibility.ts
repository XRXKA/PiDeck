/**
 * 多 Git 仓库显示/隐藏筛选的纯函数与本地持久化工具（零 React 依赖，可直接单测）。
 *
 * 持久化策略：存储「隐藏的仓库 key 列表」而非「显示的仓库列表」，
 * 这样新发现/新初始化的子仓库默认可见，不会被旧缓存意外屏蔽。
 */

function storageKey(scopeKey: string): string {
	return `pideck:git-panel:${scopeKey}:hidden-repos`;
}

export function readStoredHiddenRepos(scopeKey: string): string[] {
	try {
		const raw = localStorage.getItem(storageKey(scopeKey));
		if (!raw) return [];
		const parsed: unknown = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		return parsed.filter((item): item is string => typeof item === "string");
	} catch {
		return [];
	}
}

export function writeStoredHiddenRepos(scopeKey: string, hiddenKeys: readonly string[]): void {
	try {
		if (hiddenKeys.length === 0) {
			localStorage.removeItem(storageKey(scopeKey));
		} else {
			localStorage.setItem(storageKey(scopeKey), JSON.stringify(hiddenKeys));
		}
	} catch {
		// 预览/无存储环境仍允许本次会话内切换。
	}
}

/** 切换某个仓库的显示/隐藏状态。 */
export function toggleRepoVisibility(hiddenKeys: readonly string[], key: string): string[] {
	const set = new Set(hiddenKeys);
	if (set.has(key)) set.delete(key);
	else set.add(key);
	return Array.from(set);
}

/** 过滤出当前需要显示的仓库列表。 */
export function filterVisibleRepos<T>(repos: readonly T[], getKey: (repo: T) => string, hiddenKeys: readonly string[]): T[] {
	if (hiddenKeys.length === 0) return [...repos];
	const hiddenSet = new Set(hiddenKeys);
	return repos.filter((repo) => !hiddenSet.has(getKey(repo)));
}

/** 清理已不再存在的仓库 key，避免项目删除子仓后残留无效缓存。 */
export function pruneHiddenRepoKeys(hiddenKeys: readonly string[], existingKeys: readonly string[]): string[] {
	if (hiddenKeys.length === 0) return [];
	const existingSet = new Set(existingKeys);
	return hiddenKeys.filter((key) => existingSet.has(key));
}
