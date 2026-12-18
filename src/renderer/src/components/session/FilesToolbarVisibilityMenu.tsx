import { useAtom } from "jotai";
import { Eye, SlidersHorizontal } from "lucide-react";
import { t, type TranslationKey } from "../../i18n";
import { Button } from "../ui-shadcn/button";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "../ui-shadcn/dropdown-menu";
import { FILES_TOOLBAR_BUTTON_IDS, filesHiddenToolbarButtonsAtom, isFilesToolbarButtonVisible, toggleFilesToolbarButton, writeStoredHiddenFilesToolbarButtons, type FilesToolbarButtonId } from "./filesToolbarVisibility";

const BUTTON_LABELS: Record<FilesToolbarButtonId, TranslationKey> = {
	issueFilter: "drawer.toolbarBtnIssueFilter",
	repoFilter: "drawer.toolbarBtnRepoFilter",
	sort: "drawer.toolbarBtnSort",
	compactPackages: "drawer.toolbarBtnCompactPackages",
	search: "drawer.toolbarBtnSearch",
	openFolder: "drawer.toolbarBtnOpenFolder",
	refresh: "drawer.toolbarBtnRefresh",
	revealActiveFile: "drawer.toolbarBtnRevealActiveFile",
	collapseAll: "drawer.toolbarBtnCollapseAll",
};

/** 文件视图工具栏模块显隐配置菜单，支持按模块勾选显示或隐藏。 */
export function FilesToolbarVisibilityMenu() {
	const [hiddenButtons, setHiddenButtons] = useAtom(filesHiddenToolbarButtonsAtom);
	const hasHidden = hiddenButtons.length > 0;

	const onToggle = (id: FilesToolbarButtonId) => {
		setHiddenButtons((current) => {
			const next = toggleFilesToolbarButton(current, id);
			writeStoredHiddenFilesToolbarButtons(next);
			return next;
		});
	};

	const onShowAll = () => {
		setHiddenButtons([]);
		writeStoredHiddenFilesToolbarButtons([]);
	};

	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<Button type="button" variant="ghost" size="icon-sm" className="icon-only inline-grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-accent-foreground" title={t("git.toolbarCustomize")} aria-label={t("git.toolbarCustomize")} data-testid="files-toolbar-visibility-trigger">
					<SlidersHorizontal size={13} />
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="w-48">
				{FILES_TOOLBAR_BUTTON_IDS.map((id) => (
					<DropdownMenuCheckboxItem key={id} checked={isFilesToolbarButtonVisible(hiddenButtons, id)} onSelect={(event) => event.preventDefault()} onCheckedChange={() => onToggle(id)} data-testid={`files-toolbar-visibility-item-${id}`}>
						{t(BUTTON_LABELS[id])}
					</DropdownMenuCheckboxItem>
				))}
				{hasHidden ? (
					<>
						<DropdownMenuSeparator />
						<DropdownMenuItem onSelect={onShowAll} data-testid="files-toolbar-visibility-show-all">
							<Eye className="mr-2 size-3.5" aria-hidden="true" />
							{t("git.reposShowAll")}
						</DropdownMenuItem>
					</>
				) : null}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
