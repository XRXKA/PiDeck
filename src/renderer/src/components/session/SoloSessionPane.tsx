import { useEffect, useRef } from "react";
import { ChatSessionPane } from "./ChatSessionPane";
import { retainMountedSessionIds } from "./soloPaneKeepAlive";

/**
 * 单栏会话切换：打开的 Tab 都留下，切换只做显隐。
 * 每次拆掉时间线再重建会卡住主线程，过渡动画盖不住。分屏不走这里，那边本来就按会话挂着。
 */
export function SoloSessionPane(props: { activeSessionId: string; retainIds: readonly string[]; onFocusPane: (sessionId: string) => void }) {
	const mountedRef = useRef<string[]>(props.activeSessionId ? [props.activeSessionId] : []);
	const onFocusPaneRef = useRef(props.onFocusPane);
	onFocusPaneRef.current = props.onFocusPane;
	const focusCallbacksRef = useRef(new Map<string, () => void>());
	const getFocusCallback = (sessionId: string): (() => void) => {
		let cb = focusCallbacksRef.current.get(sessionId);
		if (!cb) {
			cb = () => onFocusPaneRef.current(sessionId);
			focusCallbacksRef.current.set(sessionId, cb);
		}
		return cb;
	};
	const ids = retainMountedSessionIds(mountedRef.current, props.activeSessionId, props.retainIds);
	useEffect(() => {
		mountedRef.current = ids;
		const alive = new Set(ids);
		for (const id of focusCallbacksRef.current.keys()) {
			if (!alive.has(id)) focusCallbacksRef.current.delete(id);
		}
	});

	return (
		<div className="flex h-full min-h-0 flex-1 flex-col">
			{ids.map((sessionId) => {
				const active = sessionId === props.activeSessionId;
				return (
					<div key={sessionId} className={active ? "flex h-full min-h-0 flex-1 flex-col" : "hidden"} hidden={!active} inert={!active}>
						<ChatSessionPane sessionId={sessionId} focused={active} parked={!active} onFocusPane={getFocusCallback(sessionId)} splitPane={false} />
					</div>
				);
			})}
		</div>
	);
}
