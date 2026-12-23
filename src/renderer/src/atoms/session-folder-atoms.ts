import { atom } from "jotai";
import type { SessionFolder } from "../../../shared/types/sessionFolders";

/** 全局项目内会话目录快照（由 useSessionFoldersSync 拉取并随 session-folders:changed 更新）。 */
export const sessionFoldersAtom = atom<SessionFolder[]>([]);

export type SessionFolderDialogRequest = { kind: "create"; projectId: string; parentId: string | null; parentName?: string; sessionId?: string } | { kind: "rename"; folder: SessionFolder } | { kind: "delete"; folder: SessionFolder };

/** 当前待展示的目录对话框请求（新建 / 新建子目录 / 重命名 / 删除确认）。 */
export const sessionFolderDialogAtom = atom<SessionFolderDialogRequest | null>(null);
