import { useEffect, useRef } from "react";
import type { AppSettings } from "../../../shared/types";
import type { PiDesktopApi } from "../../../preload";

const KNOWN_AGENT_BACKENDS: readonly string[] = ["pi", "imagegen", "videogen", "acp"];

/**
 * 默认后端（设置项 defaultAgentBackend）的兜底校正。
 *
 * 旧版本持久化里可能留着已下线的后端值。读到这类值时不抛错、也不在界面上
 * 露出无效后端，而是回落到 pi 并写回设置；用户手动选过的其它合法后端原样保留。
 *
 * 为什么放在渲染层：只有渲染层拿到完整的 settings 快照，主进程启动时只有持久化缓存。
 */
export function useAutoDefaultAgentBackend(input: { api: PiDesktopApi; settings: AppSettings; setSettings: (next: AppSettings) => void }): void {
	const { api, settings, setSettings } = input;
	// 一次写入在途时不再排第二次：settings 回写前的重渲染会再触发 effect。
	const applyingRef = useRef(false);

	useEffect(() => {
		if (applyingRef.current) return;
		if (KNOWN_AGENT_BACKENDS.includes(settings.defaultAgentBackend)) return;
		applyingRef.current = true;
		void (async () => {
			try {
				setSettings(await api.settings.update({ defaultAgentBackend: "pi" }));
			} catch {
				// 写盘失败只是这次没切过去：下次启动会重新判定，不打断界面
			} finally {
				applyingRef.current = false;
			}
		})();
	}, [api, settings.defaultAgentBackend, setSettings]);
}
