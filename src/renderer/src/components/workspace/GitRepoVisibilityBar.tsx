import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronDown, Eye, GitBranch } from "lucide-react";
import { t } from "../../i18n";
import { Button } from "../ui-shadcn/button";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "../ui-shadcn/dropdown-menu";
import { filterVisibleRepos, pruneHiddenRepoKeys, readStoredHiddenRepos, toggleRepoVisibility, writeStoredHiddenRepos } from "./gitRepoVisibility";

export type GitRepoVisibilityItem = {
	key: string;
	label: string;
};

/**
 * 统一管理多仓库的显示/隐藏状态（本机与远端共用）：
 * - 默认全部显示；
 * - 隐藏列表按 scopeKey（如 `local:${projectId}` / `remote:${projectId}`）持久化；
 * - 仓库清单变化时自动裁剪失效 key。
 */
export function useGitRepoVisibility<T>(scopeKey: string, repos: readonly T[], getKey: (repo: T) => string) {
	const [hiddenKeys, setHiddenKeys] = useState<string[]>(() => readStoredHiddenRepos(scopeKey));

	useEffect(() => {
		setHiddenKeys(readStoredHiddenRepos(scopeKey));
	}, [scopeKey]);

	const repoKeys = useMemo(() => repos.map(getKey), [repos, getKey]);

	useEffect(() => {
		if (repoKeys.length === 0) return;
		setHiddenKeys((current) => {
			const pruned = pruneHiddenRepoKeys(current, repoKeys);
			if (pruned.length === current.length) return current;
			writeStoredHiddenRepos(scopeKey, pruned);
			return pruned;
		});
	}, [scopeKey, repoKeys]);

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

	const showAll = useCallback(() => {
		setHiddenKeys((current) => {
			if (current.length === 0) return current;
			writeStoredHiddenRepos(scopeKey, []);
			return [];
		});
	}, [scopeKey]);

	const visibleRepos = useMemo(() => filterVisibleRepos(repos, getKey, hiddenKeys), [repos, getKey, hiddenKeys]);

	return {
		hiddenKeys,
		visibleRepos,
		toggleRepo,
		showAll,
	};
}

/**
 * 多仓库面板顶部的仓库显示筛选条：
 * 让用户勾选哪些仓库在源代码管理中显示，哪些隐藏。
 */
export function GitRepoVisibilityBar(props: { items: readonly GitRepoVisibilityItem[]; hiddenKeys: readonly string[]; onToggle: (key: string) => void; onShowAll: () => void }) {
	const { items, hiddenKeys, onToggle, onShowAll } = props;
	if (items.length <= 1) return null;
	const hiddenSet = new Set(hiddenKeys);
	const visibleCount = items.filter((item) => !hiddenSet.has(item.key)).length;
	const hasHidden = visibleCount < items.length;

	return (
		<div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--git-panel-border)] px-2.5 py-1.5" data-testid="git-repo-visibility-bar">
			<span className="flex min-w-0 items-center gap-1.5 truncate text-micro text-[var(--git-desc-fg)]">
				<GitBranch className="size-3.5 shrink-0" aria-hidden="true" />
				<span className="truncate">{t("git.reposVisibleCount", { visible: visibleCount, total: items.length })}</span>
			</span>
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<Button type="button" variant="ghost" size="sm" className="h-6 gap-1 px-2 text-micro" data-testid="git-repo-visibility-trigger">
						<span>{t("git.reposFilter")}</span>
						<ChevronDown className="size-3" aria-hidden="true" />
					</Button>
				</DropdownMenuTrigger>
				{/* scroll-ok: bounded —— 仓库数由发现上限封顶，不随数据无限增长 */}
				<DropdownMenuContent align="end" className="max-h-72 w-56 overflow-y-auto">
					{items.map((item) => {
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
								<span className="truncate" title={item.label}>
									{item.label}
								</span>
							</DropdownMenuCheckboxItem>
						);
					})}
					{hasHidden ? (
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
