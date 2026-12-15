import type { RefObject } from "react";
import { ClipboardPaste } from "lucide-react";
import { t } from "../../../i18n";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from "../../ui-shadcn/context-menu";
import { Textarea } from "../../ui-shadcn/textarea";

export function GitCommitMessageInput(props: { inputRef: RefObject<HTMLTextAreaElement | null>; currentBranch?: string | null; value: string; onChange: (value: string) => void; onSubmit: () => void; onPaste: () => void }) {
	return (
		<ContextMenu>
			<ContextMenuTrigger asChild>
				<Textarea
					ref={props.inputRef}
					className="git-scm-input min-h-14 max-h-[100px] w-full resize-y rounded-sm border border-[var(--git-input-border)] bg-[var(--git-input-bg)] px-2 py-1 text-control leading-[20px] text-[var(--git-panel-fg)] outline-none placeholder:text-[var(--git-desc-fg)]"
					placeholder={t("git.commitPlaceholder", {
						branch: props.currentBranch ?? "HEAD",
					})}
					value={props.value}
					onChange={(event) => props.onChange(event.target.value)}
					onKeyDown={(event) => {
						if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
							event.preventDefault();
							props.onSubmit();
						}
					}}
					rows={3}
				/>
			</ContextMenuTrigger>
			<ContextMenuContent alignOffset={-6}>
				<ContextMenuItem onSelect={props.onPaste}>
					<ClipboardPaste size={13} strokeWidth={2} aria-hidden="true" />
					{t("common.paste")}
				</ContextMenuItem>
			</ContextMenuContent>
		</ContextMenu>
	);
}
