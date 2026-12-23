import { useAtomValue, useSetAtom } from "jotai";
import { Check, FolderInput, FolderMinus, FolderPlus } from "lucide-react";
import { sessionFolderDialogAtom, sessionFoldersAtom } from "../../atoms/session-folder-atoms";
import { desktopApi } from "../../desktopApi";
import { t } from "../../i18n";
import { showNotice } from "../../utils/notice";
import { DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger } from "../ui-shadcn/dropdown-menu";
import { findSessionFolderId, flattenFolderOptions } from "./sessionFoldersModel";

/**
 * 会话 / Agent 右键菜单内的「移动到目录」子菜单。
 * 自动从 Jotai atom 读取该项目全部多级目录，支持直接移入、移出回根目录与「新建目录并移入」。
 */
export function SessionFolderMoveSubmenu(props: { projectId: string; sessionId: string; onDone: () => void }) {
	const { projectId, sessionId, onDone } = props;
	const folders = useAtomValue(sessionFoldersAtom);
	const setDialog = useSetAtom(sessionFolderDialogAtom);
	const options = flattenFolderOptions(folders, projectId);
	const currentFolderId = findSessionFolderId(folders, projectId, sessionId);

	const move = (folderId: string | null) => {
		onDone();
		void desktopApi.sessionFolders.moveSession({ projectId, sessionId, folderId }).catch((error) => showNotice(error instanceof Error ? error.message : t("sessionFolder.operationFailed"), 4000, "error"));
	};

	return (
		<DropdownMenuSub>
			<DropdownMenuSubTrigger>
				<FolderInput className="size-3.5" aria-hidden="true" />
				{t("sessionFolder.moveToFolder")}
			</DropdownMenuSubTrigger>
			{/* scroll-ok: bounded —— 目录总数受 SESSION_FOLDER_COUNT_LIMIT 硬上限约束，且为瞬时右键子菜单。 */}
			<DropdownMenuSubContent className="max-h-72 min-w-44 overflow-y-auto">
				{currentFolderId !== null && (
					<>
						<DropdownMenuItem onSelect={() => move(null)}>
							<FolderMinus className="size-3.5" aria-hidden="true" />
							{t("sessionFolder.moveOutToRoot")}
						</DropdownMenuItem>
						<DropdownMenuSeparator />
					</>
				)}
				{options.map((option) => {
					const active = option.id === currentFolderId;
					return (
						<DropdownMenuItem key={option.id} disabled={active} title={option.pathLabel} style={{ paddingLeft: `${8 + (option.depth - 1) * 12}px` }} onSelect={() => move(option.id)}>
							<span className="min-w-0 flex-1 truncate">{option.name}</span>
							{active && <Check className="size-3.5 shrink-0 text-primary" aria-hidden="true" />}
						</DropdownMenuItem>
					);
				})}
				{options.length > 0 && <DropdownMenuSeparator />}
				<DropdownMenuItem
					onSelect={() => {
						onDone();
						setDialog({ kind: "create", projectId, parentId: null, sessionId });
					}}
				>
					<FolderPlus className="size-3.5" aria-hidden="true" />
					{t("sessionFolder.createAndMove")}
				</DropdownMenuItem>
			</DropdownMenuSubContent>
		</DropdownMenuSub>
	);
}
