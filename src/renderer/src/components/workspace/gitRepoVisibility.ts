/**
 * 多 Git 仓库显示/隐藏与按 Issue 筛选的纯函数与本地持久化工具（零 React 依赖，可直接单测）。
 *
 * 持久化策略：存储「隐藏的仓库 key 列表」而非「显示的仓库列表」，
 * 这样新发现/新初始化的子仓库默认可见，不会被旧缓存意外屏蔽。
 */

const ISSUE_KEY_RE = /(?:^|[^A-Za-z0-9])([A-Za-z][A-Za-z0-9]+-\d+)(?=$|[^A-Za-z0-9])/;

function hiddenStorageKey(scopeKey: string): string {
	return `pideck:git-panel:${scopeKey}:hidden-repos`;
}

function issueStorageKey(scopeKey: string): string {
	return `pideck:git-panel:${scopeKey}:selected-issue`;
}

export function readStoredHiddenRepos(scopeKey: string): string[] {
	try {
		const raw = localStorage.getItem(hiddenStorageKey(scopeKey));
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
			localStorage.removeItem(hiddenStorageKey(scopeKey));
		} else {
			localStorage.setItem(hiddenStorageKey(scopeKey), JSON.stringify(hiddenKeys));
		}
	} catch {
		// 预览/无存储环境仍允许本次会话内切换。
	}
}

export function readStoredSelectedIssue(scopeKey: string): string | null {
	try {
		const raw = localStorage.getItem(issueStorageKey(scopeKey));
		return raw && raw.trim() ? raw.trim() : null;
	} catch {
		return null;
	}
}

export function writeStoredSelectedIssue(scopeKey: string, issueKey: string | null): void {
	try {
		if (!issueKey) localStorage.removeItem(issueStorageKey(scopeKey));
		else localStorage.setItem(issueStorageKey(scopeKey), issueKey);
	} catch {
		// 预览/无存储环境仍允许本次会话内切换。
	}
}

/**
 * 从分支名、仓库相对路径或仓库名中提取 Issue 编号（如 ASON-965）。
 * 优先分支名（更精准反映当前工作分支所属问题），其次路径与名称。
 */
export function extractRepoIssueKey(source: { key: string; label: string; branch?: string | null }): string | null {
	const candidates = [source.branch, source.key, source.label];
	for (const candidate of candidates) {
		if (!candidate) continue;
		const match = ISSUE_KEY_RE.exec(candidate);
		if (match?.[1]) return match[1].toUpperCase();
	}
	return null;
}

/** 汇总所有非空 Issue 及其关联仓库数，按 Issue 名称排序。 */
export function summarizeRepoIssues(issueKeys: readonly (string | null)[]): { issue: string; count: number }[] {
	const counts = new Map<string, number>();
	for (const key of issueKeys) {
		if (!key) continue;
		counts.set(key, (counts.get(key) ?? 0) + 1);
	}
	return Array.from(counts.entries())
		.sort((a, b) => a[0].localeCompare(b[0]))
		.map(([issue, count]) => ({ issue, count }));
}

/** 切换某个仓库的显示/隐藏状态。 */
export function toggleRepoVisibility(hiddenKeys: readonly string[], key: string): string[] {
	const set = new Set(hiddenKeys);
	if (set.has(key)) set.delete(key);
	else set.add(key);
	return Array.from(set);
}

/** 过滤出当前需要显示的仓库列表（兼容未传 Issue 参数的简单用法）。 */
export function filterVisibleRepos<T>(repos: readonly T[], getKey: (repo: T) => string, hiddenKeys: readonly string[]): T[] {
	if (hiddenKeys.length === 0) return [...repos];
	const hiddenSet = new Set(hiddenKeys);
	return repos.filter((repo) => !hiddenSet.has(getKey(repo)));
}

/** 先按选定 Issue 过滤（若有），再按隐藏仓库集合过滤。 */
export function filterReposByIssueAndVisibility<T>(repos: readonly T[], getKey: (repo: T) => string, getIssueKey: (repo: T) => string | null, hiddenKeys: readonly string[], selectedIssue: string | null): T[] {
	const hiddenSet = hiddenKeys.length > 0 ? new Set(hiddenKeys) : null;
	return repos.filter((repo) => {
		if (selectedIssue && getIssueKey(repo) !== selectedIssue) return false;
		if (hiddenSet && hiddenSet.has(getKey(repo))) return false;
		return true;
	});
}

/** 清理已不再存在的仓库 key，避免项目删除子仓后残留无效缓存。 */
export function pruneHiddenRepoKeys(hiddenKeys: readonly string[], existingKeys: readonly string[]): string[] {
	if (hiddenKeys.length === 0) return [];
	const existingSet = new Set(existingKeys);
	return hiddenKeys.filter((key) => existingSet.has(key));
}
