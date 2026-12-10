import { useCallback, type Dispatch, type SetStateAction } from "react";
import type { ConfigTab } from "../configTypes";
import { t } from "../../i18n";

type ConfigWriteFlowDeps = {
	setSaving: Dispatch<SetStateAction<boolean>>;
	setError: Dispatch<SetStateAction<string | null>>;
	onSaved: () => void;
	showToast: (message: string) => void;
	clearDirty: (tabKey: string) => void;
	reloadConfig: (target: ConfigTab, options?: { force?: boolean }) => Promise<void>;
};

/**
 * 落盘流程的两块公共语义：统一保存（saving/error/toast/清脏标记）与安装类动作的整页重载。
 * 各 Tab 的保存 hook 都经 saveAndReload 上报同一套状态，避免每页各写一份 try/catch。
 */
export function useConfigWriteFlow(deps: ConfigWriteFlowDeps) {
	const { setSaving, setError, onSaved, showToast, clearDirty, reloadConfig } = deps;

	/** 统一保存流程：写盘 → 校验 → toast；成功时清除对应 tab 的未保存标记，返回是否成功。 */
	const saveAndReload = async (saveFn: () => Promise<{ valid: boolean; error?: string }>, successMessage?: string, dirtyKey?: string): Promise<boolean> => {
		setSaving(true);
		setError(null);
		try {
			const result = await saveFn();
			if (!result.valid) {
				setError(result.error ?? t("config.saveFailed"));
				return false;
			}
			onSaved();
			showToast(successMessage ?? t("config.saved"));
			if (dirtyKey) clearDirty(dirtyKey);
			return true;
		} catch (e) {
			setError(e instanceof Error ? e.message : String(e));
			return false;
		} finally {
			setSaving(false);
		}
	};

	/** TokenDance 一键安装成功：主进程已直写 models.json，这里只做整页重载。 */
	const handleTokendanceInstalled = useCallback(() => {
		// 主进程已直接落盘 models.json：以磁盘为准整页重载（force 清空草稿保留集——
		// 安装是明确的落盘动作，与保存/导入同语义）。
		void reloadConfig("models", { force: true }).catch(() => undefined);
	}, [reloadConfig]);

	return { saveAndReload, handleTokendanceInstalled };
}
