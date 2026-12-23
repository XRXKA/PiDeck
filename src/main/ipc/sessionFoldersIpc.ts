/**
 * 项目内会话目录 IPC：只做入参校验与日志，业务在 SessionFolderStore。
 * 变更统一经 store.onChanged 广播 session-folders:changed。
 */
import { ipcMain } from "electron";
import { ipcChannels } from "../../shared/ipc";
import { SESSION_FOLDER_META_MAX_CHARS, SESSION_FOLDER_NAME_MAX_CHARS } from "../../shared/types/sessionFolders";
import type { SessionFolderStore } from "../sessions/SessionFolderStore";
import type { AppLogger } from "../logging/AppLogger";

export type SessionFoldersIpcDeps = {
	store: SessionFolderStore;
	appLogger: AppLogger;
};

function requireString(value: unknown, maxLen: number): string {
	const trimmed = typeof value === "string" ? value.trim() : "";
	if (!trimmed || trimmed.length > maxLen) throw new Error("invalid-session-folder");
	return trimmed;
}

function optionalNullableString(value: unknown, maxLen: number): string | null | undefined {
	if (value === undefined) return undefined;
	if (value === null) return null;
	return requireString(value, maxLen);
}

export function registerSessionFoldersIpc(deps: SessionFoldersIpcDeps): () => void {
	const { store, appLogger } = deps;

	ipcMain.handle(ipcChannels.sessionFoldersList, async () => store.list());

	ipcMain.handle(ipcChannels.sessionFoldersCreate, async (_event, input: unknown) => {
		if (typeof input !== "object" || input === null || Array.isArray(input)) throw new Error("invalid-session-folder");
		const raw = input as Record<string, unknown>;
		const projectId = requireString(raw.projectId, SESSION_FOLDER_META_MAX_CHARS);
		const name = requireString(raw.name, SESSION_FOLDER_NAME_MAX_CHARS);
		const parentId = optionalNullableString(raw.parentId, SESSION_FOLDER_META_MAX_CHARS);
		const sessionId = raw.sessionId === undefined ? undefined : requireString(raw.sessionId, SESSION_FOLDER_META_MAX_CHARS);
		const folders = await store.create({ projectId, parentId, name, sessionId });
		void appLogger.info("sessionFolders", "Created session folder", { projectId, parentId: parentId ?? null, name });
		return folders;
	});

	ipcMain.handle(ipcChannels.sessionFoldersRename, async (_event, input: unknown) => {
		if (typeof input !== "object" || input === null || Array.isArray(input)) throw new Error("invalid-session-folder");
		const raw = input as Record<string, unknown>;
		const folderId = requireString(raw.folderId, SESSION_FOLDER_META_MAX_CHARS);
		const name = requireString(raw.name, SESSION_FOLDER_NAME_MAX_CHARS);
		const folders = await store.rename({ folderId, name });
		void appLogger.info("sessionFolders", "Renamed session folder", { folderId, name });
		return folders;
	});

	ipcMain.handle(ipcChannels.sessionFoldersDelete, async (_event, folderId: unknown) => {
		const id = requireString(folderId, SESSION_FOLDER_META_MAX_CHARS);
		const folders = await store.delete(id);
		void appLogger.info("sessionFolders", "Deleted session folder", { folderId: id });
		return folders;
	});

	ipcMain.handle(ipcChannels.sessionFoldersMoveSession, async (_event, input: unknown) => {
		if (typeof input !== "object" || input === null || Array.isArray(input)) throw new Error("invalid-session-folder");
		const raw = input as Record<string, unknown>;
		const projectId = requireString(raw.projectId, SESSION_FOLDER_META_MAX_CHARS);
		const sessionId = requireString(raw.sessionId, SESSION_FOLDER_META_MAX_CHARS);
		const folderId = raw.folderId === null ? null : requireString(raw.folderId, SESSION_FOLDER_META_MAX_CHARS);
		const folders = await store.moveSession({ projectId, sessionId, folderId });
		void appLogger.info("sessionFolders", "Moved session to folder", { projectId, sessionId, folderId });
		return folders;
	});

	return () => {
		ipcMain.removeHandler(ipcChannels.sessionFoldersList);
		ipcMain.removeHandler(ipcChannels.sessionFoldersCreate);
		ipcMain.removeHandler(ipcChannels.sessionFoldersRename);
		ipcMain.removeHandler(ipcChannels.sessionFoldersDelete);
		ipcMain.removeHandler(ipcChannels.sessionFoldersMoveSession);
	};
}
