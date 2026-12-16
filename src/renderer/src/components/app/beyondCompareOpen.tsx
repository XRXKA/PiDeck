import { GitCompareArrows } from "lucide-react";
import { t } from "../../i18n";
import { Button } from "../ui-shadcn/button";
import { openDiffWithBeyondCompare, type BeyondCompareOpenArgs } from "./beyondCompareAction";

export function BeyondCompareButton(props: BeyondCompareOpenArgs) {
	return (
		<Button variant="ghost" size="icon-sm" title={t("editor.openInBeyondCompare")} aria-label={t("editor.openInBeyondCompare")} onClick={() => openDiffWithBeyondCompare(props)} data-testid="editor-open-beyond-compare">
			<GitCompareArrows size={15} />
		</Button>
	);
}
