import { useEffect, useState, type FormEvent } from "react";
import { useAtom } from "jotai";
import { SESSION_FOLDER_NAME_MAX_CHARS } from "../../../../shared/types/sessionFolders";
import { sessionFolderDialogAtom } from "../../atoms/session-folder-atoms";
import { desktopApi } from "../../desktopApi";
import { t } from "../../i18n";
import { showNotice } from "../../utils/notice";
import { Button } from "../ui-shadcn/button";
import { ConfirmDialog } from "../ui-shadcn/ConfirmDialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui-shadcn/dialog";
import { Input } from "../ui-shadcn/input";

/**
 * 项目内会话目录的新建 / 新建子目录 / 重命名 / 删除确认对话框。
 * 由 ProjectTree 挂载一次，通过 sessionFolderDialogAtom 从项目菜单、目录行与会话菜单统一唤起。
 */
export function SessionFolderDialogs() {
	const [dialog, setDialog] = useAtom(sessionFolderDialogAtom);
	const [name, setName] = useState("");
	const [busy, setBusy] = useState(false);

	useEffect(() => {
		if (dialog?.kind === "rename") setName(dialog.folder.name);
		else if (dialog?.kind === "create") setName("");
		setBusy(false);
	}, [dialog]);

	if (!dialog) return null;

	const close = () => {
		if (!busy) setDialog(null);
	};

	if (dialog.kind === "delete") {
		return (
			<ConfirmDialog
				title={t("sessionFolder.deleteTitle")}
				message={t("sessionFolder.deleteMessage", { name: dialog.folder.name })}
				confirmLabel={t("common.delete")}
				danger
				onCancel={close}
				onConfirm={() => {
					setBusy(true);
					void desktopApi.sessionFolders
						.delete(dialog.folder.id)
						.then(() => setDialog(null))
						.catch((error) => {
							setBusy(false);
							showNotice(error instanceof Error ? error.message : t("sessionFolder.operationFailed"), 4000, "error");
						});
				}}
			/>
		);
	}

	const isCreate = dialog.kind === "create";
	const trimmed = name.trim();
	const canSubmit = trimmed.length > 0 && !busy;

	const handleSubmit = (event: FormEvent) => {
		event.preventDefault();
		if (!canSubmit) return;
		setBusy(true);
		const action = isCreate
			? desktopApi.sessionFolders.create({
					projectId: dialog.projectId,
					parentId: dialog.parentId,
					name: trimmed,
					...(dialog.sessionId ? { sessionId: dialog.sessionId } : {}),
				})
			: desktopApi.sessionFolders.rename({
					folderId: dialog.folder.id,
					name: trimmed,
				});
		void action
			.then(() => setDialog(null))
			.catch((error) => {
				setBusy(false);
				const raw = error instanceof Error ? error.message : "";
				const message = raw.includes("max-depth") ? t("sessionFolder.maxDepthReached") : raw || t("sessionFolder.operationFailed");
				showNotice(message, 4000, "error");
			});
	};

	const title = isCreate ? (dialog.parentId ? t("sessionFolder.createSubfolderTitle") : t("sessionFolder.createTitle")) : t("sessionFolder.renameTitle");
	const description = isCreate && dialog.parentName ? t("sessionFolder.createSubfolderDesc", { parent: dialog.parentName }) : isCreate ? t("sessionFolder.createDesc") : t("sessionFolder.renameDesc");

	return (
		<Dialog open onOpenChange={(open) => (!open ? close() : undefined)}>
			<DialogContent className="max-w-sm">
				<DialogHeader>
					<DialogTitle>{title}</DialogTitle>
					<DialogDescription>{description}</DialogDescription>
				</DialogHeader>
				<form onSubmit={handleSubmit} className="space-y-3">
					<Input autoFocus value={name} maxLength={SESSION_FOLDER_NAME_MAX_CHARS} placeholder={t("sessionFolder.namePlaceholder")} onChange={(event) => setName(event.target.value)} />
					<DialogFooter>
						<Button type="button" variant="outline" onClick={close} disabled={busy}>
							{t("common.cancel")}
						</Button>
						<Button type="submit" disabled={!canSubmit}>
							{isCreate ? t("sessionFolder.createAction") : t("common.save")}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
