import { useAtom } from "jotai";
import { Eye, SlidersHorizontal } from "lucide-react";
import { t, type TranslationKey } from "../../../i18n";
import { Button } from "../../ui-shadcn/button";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "../../ui-shadcn/dropdown-menu";
import { GIT_TOOLBAR_BUTTON_IDS, gitHiddenToolbarButtonsAtom, isGitToolbarButtonVisible, toggleGitToolbarButton, writeStoredHiddenToolbarButtons, type GitToolbarButtonId } from "./gitToolbarVisibility";

const BUTTON_LABELS: Record<GitToolbarButtonId, TranslationKey> = {
	branch: "git.toolbarBtnBranch",
	refresh: "common.refresh",
	commitBox: "git.toolbarBtnCommitBox",
	push: "git.push",
	pull: "git.pull",
	viewMode: "git.toolbarBtnViewMode",
	collapseExpand: "git.toolbarBtnCollapseExpand",
};

export function GitToolbarVisibilityMenu() {
	const [hiddenButtons, setHiddenButtons] = useAtom(gitHiddenToolbarButtonsAtom);
	const hasHidden = hiddenButtons.length > 0;

	const onToggle = (id: GitToolbarButtonId) => {
		setHiddenButtons((current) => {
			const next = toggleGitToolbarButton(current, id);
			writeStoredHiddenToolbarButtons(next);
			return next;
		});
	};

	const onShowAll = () => {
		setHiddenButtons([]);
		writeStoredHiddenToolbarButtons([]);
	};

	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<Button type="button" variant="ghost" size="icon-sm" className="size-6" title={t("git.toolbarCustomize")} aria-label={t("git.toolbarCustomize")} data-testid="git-toolbar-visibility-trigger">
					<SlidersHorizontal size={13} />
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="w-48">
				{GIT_TOOLBAR_BUTTON_IDS.map((id) => (
					<DropdownMenuCheckboxItem key={id} checked={isGitToolbarButtonVisible(hiddenButtons, id)} onSelect={(event) => event.preventDefault()} onCheckedChange={() => onToggle(id)} data-testid={`git-toolbar-visibility-item-${id}`}>
						{t(BUTTON_LABELS[id])}
					</DropdownMenuCheckboxItem>
				))}
				{hasHidden ? (
					<>
						<DropdownMenuSeparator />
						<DropdownMenuItem onSelect={onShowAll} data-testid="git-toolbar-visibility-show-all">
							<Eye className="mr-2 size-3.5" aria-hidden="true" />
							{t("git.reposShowAll")}
						</DropdownMenuItem>
					</>
				) : null}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
