import { ChevronDown, FolderGit2 } from "lucide-react";

/** 多仓库模式下可点击的仓库标题按钮：点击折叠或展开该仓库的更改内容。 */
export function GitRepoCollapseButton(props: { label: string; collapsed: boolean; onToggle: () => void }) {
	return (
		<button
			type="button"
			className="flex min-w-0 flex-1 items-center gap-1 rounded-sm px-1 py-0.5 text-left text-xs font-semibold text-[var(--git-panel-fg)] transition-colors hover:bg-[var(--git-panel-hover)]"
			title={props.label}
			aria-expanded={!props.collapsed}
			data-testid="git-repo-collapse-toggle"
			onClick={props.onToggle}
		>
			<ChevronDown size={13} className={`shrink-0 text-muted-foreground transition-transform duration-fast${props.collapsed ? " -rotate-90" : ""}`} aria-hidden="true" />
			<FolderGit2 size={13} className="shrink-0 text-muted-foreground" aria-hidden="true" />
			<span className="min-w-0 truncate">{props.label}</span>
		</button>
	);
}
