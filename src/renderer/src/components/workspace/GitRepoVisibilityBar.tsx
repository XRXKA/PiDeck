import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronDown, Eye, Filter, GitBranch, RefreshCw } from "lucide-react";
import { t } from "../../i18n";
import { Button } from "../ui-shadcn/button";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from "../ui-shadcn/dropdown-menu";
import { filterReposByIssueAndVisibility, pruneHiddenRepoKeys, readStoredHiddenRepos, readStoredSelectedIssue, summarizeRepoIssues, toggleRepoVisibility, writeStoredHiddenRepos, writeStoredSelectedIssue } from "./gitRepoVisibility";

export type GitRepoVisibilityItem = {
	key: string;
	label: string;
	issueKey?: string | null;
};

/**
 * 统一管理多仓库的「按 Issue 筛选」与「按仓库显示/隐藏」（本机与远端共用）：
 * - 默认全部显示、不限 Issue；
 * - 状态按 scopeKey（如 `local:${projectId}` / `remote:${projectId}`）持久化；
 * - 仓库或 Issue 清单变化时自动裁剪失效值。
 */
export function useGitRepoVisibility<T>(scopeKey: string, repos: readonly T[], getKey: (repo: T) => string, getIssueKey?: (repo: T) => string | null) {
	const [hiddenKeys, setHiddenKeys] = useState<string[]>(() => readStoredHiddenRepos(scopeKey));
	const [selectedIssue, setSelectedIssue] = useState<string | null>(() => readStoredSelectedIssue(scopeKey));

	useEffect(() => {
		setHiddenKeys(readStoredHiddenRepos(scopeKey));
		setSelectedIssue(readStoredSelectedIssue(scopeKey));
	}, [scopeKey]);

	const repoKeys = useMemo(() => repos.map(getKey), [repos, getKey]);
	const resolveIssue = useCallback((repo: T) => (getIssueKey ? getIssueKey(repo) : null), [getIssueKey]);
	const issues = useMemo(() => summarizeRepoIssues(repos.map(resolveIssue)), [repos, resolveIssue]);

	useEffect(() => {
		if (repoKeys.length === 0) return;
		setHiddenKeys((current) => {
			const pruned = pruneHiddenRepoKeys(current, repoKeys);
			if (pruned.length === current.length) return current;
			writeStoredHiddenRepos(scopeKey, pruned);
			return pruned;
		});
	}, [scopeKey, repoKeys]);

	useEffect(() => {
		if (!selectedIssue || repos.length === 0) return;
		if (!issues.some((entry) => entry.issue === selectedIssue)) {
			setSelectedIssue(null);
			writeStoredSelectedIssue(scopeKey, null);
		}
	}, [scopeKey, selectedIssue, issues, repos.length]);

	const toggleRepo = useCallback(
		(key: string) => {
			setHiddenKeys((current) => {
				const next = toggleRepoVisibility(current, key);
				writeStoredHiddenRepos(scopeKey, next);
				return next;
			});
		},
		[scopeKey],
	);

	const selectIssue = useCallback(
		(issueKey: string | null) => {
			setSelectedIssue(issueKey);
			writeStoredSelectedIssue(scopeKey, issueKey);
		},
		[scopeKey],
	);

	const showAll = useCallback(() => {
		setHiddenKeys((current) => {
			if (current.length > 0) writeStoredHiddenRepos(scopeKey, []);
			return [];
		});
		setSelectedIssue((current) => {
			if (current !== null) writeStoredSelectedIssue(scopeKey, null);
			return null;
		});
	}, [scopeKey]);

	const visibleRepos = useMemo(() => filterReposByIssueAndVisibility(repos, getKey, resolveIssue, hiddenKeys, selectedIssue), [repos, getKey, resolveIssue, hiddenKeys, selectedIssue]);

	return {
		hiddenKeys,
		selectedIssue,
		issues,
		visibleRepos,
		toggleRepo,
		selectIssue,
		showAll,
	};
}

export function GitIssueFilterDropdown(props: { issues: readonly { issue: string; count: number }[]; selectedIssue: string | null; onSelectIssue: (issue: string | null) => void; compact?: boolean }) {
	const { issues, selectedIssue, onSelectIssue, compact = false } = props;
	if (issues.length === 0) return null;
	const label = selectedIssue ? `${t("git.issueFilterAll")}: ${selectedIssue}` : t("git.issueFilterAll");

	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				{compact ? (
					<Button
						type="button"
						variant="ghost"
						size="icon-sm"
						className={selectedIssue ? "icon-only inline-grid size-6 place-items-center rounded-md bg-muted text-foreground" : "icon-only inline-grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-accent-foreground"}
						title={label}
						aria-label={label}
						aria-pressed={selectedIssue !== null}
						data-testid="git-issue-filter-trigger"
					>
						<Filter size={13} aria-hidden="true" />
					</Button>
				) : (
					<Button type="button" variant={selectedIssue ? "secondary" : "ghost"} size="sm" className="h-6 max-w-32 gap-1 px-2 text-micro" data-testid="git-issue-filter-trigger">
						<Filter className="size-3 shrink-0" aria-hidden="true" />
						<span className="truncate">{selectedIssue ?? t("git.issueFilterAll")}</span>
						<ChevronDown className="size-3 shrink-0" aria-hidden="true" />
					</Button>
				)}
			</DropdownMenuTrigger>
			{/* scroll-ok: bounded —— Issue 数量受单项目仓库上限（50）约束 */}
			<DropdownMenuContent align="end" className="max-h-72 w-52 overflow-y-auto">
				<DropdownMenuRadioGroup value={selectedIssue ?? "__all__"} onValueChange={(value) => onSelectIssue(value === "__all__" ? null : value)}>
					<DropdownMenuRadioItem value="__all__" data-testid="git-issue-filter-all">
						{t("git.issueFilterAll")}
					</DropdownMenuRadioItem>
					<DropdownMenuSeparator />
					{issues.map((entry) => (
						<DropdownMenuRadioItem key={entry.issue} value={entry.issue} data-testid={`git-issue-filter-${entry.issue}`}>
							<span className="min-w-0 flex-1 truncate">{entry.issue}</span>
							<span className="ml-2 text-micro text-muted-foreground tabular-nums">{entry.count}</span>
						</DropdownMenuRadioItem>
					))}
				</DropdownMenuRadioGroup>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

export function GitRepoFilterDropdown(props: { items: readonly GitRepoVisibilityItem[]; hiddenKeys: readonly string[]; selectedIssue?: string | null; onToggle: (key: string) => void; onShowAll: () => void; compact?: boolean }) {
	const { items, hiddenKeys, selectedIssue = null, onToggle, onShowAll, compact = false } = props;
	if (items.length <= 1) return null;
	const hiddenSet = new Set(hiddenKeys);
	const issueFilteredItems = selectedIssue ? items.filter((item) => item.issueKey === selectedIssue) : items;
	const visibleCount = issueFilteredItems.filter((item) => !hiddenSet.has(item.key)).length;
	const hasFilter = visibleCount < items.length || selectedIssue !== null;
	const countTitle = t("git.reposVisibleCount", { visible: visibleCount, total: items.length });

	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				{compact ? (
					<Button
						type="button"
						variant="ghost"
						size="sm"
						className={hasFilter ? "h-6 shrink-0 gap-1 rounded-md bg-muted px-1.5 text-[11px] text-foreground tabular-nums" : "h-6 shrink-0 gap-1 rounded-md px-1.5 text-[11px] text-muted-foreground tabular-nums hover:bg-accent hover:text-accent-foreground"}
						title={`${t("git.reposFilter")} · ${countTitle}`}
						aria-label={t("git.reposFilter")}
						aria-pressed={hasFilter}
						data-testid="git-repo-visibility-trigger"
					>
						<GitBranch size={12} className="shrink-0" aria-hidden="true" />
						<span>
							{visibleCount}/{items.length}
						</span>
					</Button>
				) : (
					<Button type="button" variant="ghost" size="sm" className="h-6 gap-1 px-2 text-micro" data-testid="git-repo-visibility-trigger">
						<span>{t("git.reposFilter")}</span>
						<ChevronDown className="size-3" aria-hidden="true" />
					</Button>
				)}
			</DropdownMenuTrigger>
			{/* scroll-ok: bounded —— 仓库数由发现上限封顶，不随数据无限增长 */}
			<DropdownMenuContent align="end" className="max-h-72 w-64 overflow-y-auto">
				{issueFilteredItems.map((item) => {
					const checked = !hiddenSet.has(item.key);
					return (
						<DropdownMenuCheckboxItem
							key={item.key}
							checked={checked}
							// 阻止点击后关闭菜单，方便用户连续勾选多个仓库。
							onSelect={(event) => event.preventDefault()}
							onCheckedChange={() => onToggle(item.key)}
							data-testid={`git-repo-visibility-item-${item.key || "root"}`}
						>
							<span className="min-w-0 flex-1 truncate" title={item.label}>
								{item.label}
							</span>
							{item.issueKey && !selectedIssue ? <span className="ml-2 shrink-0 rounded bg-muted px-1 py-0.5 font-mono text-[10px] text-muted-foreground">{item.issueKey}</span> : null}
						</DropdownMenuCheckboxItem>
					);
				})}
				{hasFilter ? (
					<>
						<DropdownMenuSeparator />
						<DropdownMenuItem onSelect={onShowAll} data-testid="git-repo-visibility-show-all">
							<Eye className="mr-2 size-3.5" aria-hidden="true" />
							{t("git.reposShowAll")}
						</DropdownMenuItem>
					</>
				) : null}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

/**
 * 多仓库面板顶部的筛选条：支持「按 Issue 筛选」与「按仓库勾选显示/隐藏」。
 */
export function GitRepoVisibilityBar(props: {
	items: readonly GitRepoVisibilityItem[];
	hiddenKeys: readonly string[];
	issues?: readonly { issue: string; count: number }[];
	selectedIssue?: string | null;
	onSelectIssue?: (issue: string | null) => void;
	onToggle: (key: string) => void;
	onShowAll: () => void;
	onRefresh?: () => void;
	refreshing?: boolean;
}) {
	const { items, hiddenKeys, issues = [], selectedIssue = null, onSelectIssue, onToggle, onShowAll, onRefresh, refreshing = false } = props;
	if (items.length <= 1 && !onRefresh) return null;
	const hiddenSet = new Set(hiddenKeys);
	const issueFilteredItems = selectedIssue ? items.filter((item) => item.issueKey === selectedIssue) : items;
	const visibleCount = issueFilteredItems.filter((item) => !hiddenSet.has(item.key)).length;
	const showFilterControls = items.length > 1;

	return (
		<div className="flex shrink-0 flex-wrap items-center justify-between gap-1.5 border-b border-[var(--git-panel-border)] px-2.5 py-1.5" data-testid="git-repo-visibility-bar">
			<span className="flex min-w-0 items-center gap-1.5 truncate text-micro text-[var(--git-desc-fg)]">
				<GitBranch className="size-3.5 shrink-0" aria-hidden="true" />
				<span className="truncate">{t("git.reposVisibleCount", { visible: visibleCount, total: items.length })}</span>
			</span>
			<div className="flex shrink-0 items-center gap-1">
				{showFilterControls && onSelectIssue && <GitIssueFilterDropdown issues={issues} selectedIssue={selectedIssue} onSelectIssue={onSelectIssue} />}
				{showFilterControls && <GitRepoFilterDropdown items={items} hiddenKeys={hiddenKeys} selectedIssue={selectedIssue} onToggle={onToggle} onShowAll={onShowAll} />}
				{onRefresh && (
					<Button type="button" variant="ghost" size="icon-sm" className="size-6" title={t("git.refreshRepos")} aria-label={t("git.refreshRepos")} disabled={refreshing} onClick={onRefresh} data-testid="git-repos-refresh">
						<RefreshCw size={13} className={refreshing ? "animate-pideck-spin" : undefined} />
					</Button>
				)}
			</div>
		</div>
	);
}

export function AllReposHiddenNotice(props: { onShowAll: () => void }) {
	return (
		<div className="flex flex-col items-center justify-center gap-2 px-4 py-8 text-center" data-testid="git-all-repos-hidden">
			<p className="text-caption text-[var(--git-desc-fg)]">{t("git.reposAllHidden")}</p>
			<Button type="button" variant="outline" size="sm" className="h-7 text-micro" onClick={props.onShowAll}>
				{t("git.reposShowAll")}
			</Button>
		</div>
	);
}
