import { useEffect } from "react";
import { useAtomValue, useSetAtom } from "jotai";
import type { SessionFolder } from "../../../../shared/types/sessionFolders";
import { desktopApi } from "../../desktopApi";
import { sessionFoldersAtom } from "../../atoms/session-folder-atoms";

/**
 * 全局订阅一次项目内会话目录数据（与主进程 SessionFolderStore 同步）。
 * 侧栏多个项目树与菜单共用同一份 Jotai atom，避免每个项目各发一次 list IPC。
 */
export function useSessionFoldersSync(): void {
	const setFolders = useSetAtom(sessionFoldersAtom);
	useEffect(() => {
		const api = desktopApi.sessionFolders;
		if (!api) return;
		let disposed = false;
		const refresh = () => {
			void api
				.list()
				.then((next) => {
					if (!disposed) setFolders(next);
				})
				.catch(() => undefined);
		};
		refresh();
		const unsubscribe = api.onChanged(refresh);
		return () => {
			disposed = true;
			unsubscribe();
		};
	}, [setFolders]);
}

/** 读取当前全部项目内会话目录快照。 */
export function useSessionFolders(): SessionFolder[] {
	return useAtomValue(sessionFoldersAtom);
}
