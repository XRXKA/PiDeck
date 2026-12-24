import { useEffect, useRef } from "react";
import { ChatSessionPane } from "./ChatSessionPane";
import { computeParkedScrollSnapshot, parkedPaneScrollStore } from "./parkedPaneState";
import { retainMountedSessionIds } from "./soloPaneKeepAlive";

function findPaneScroller(container: HTMLElement | null, sessionId: string): HTMLElement | null {
	if (!container) return null;
	const escaped = typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(sessionId) : sessionId;
	return container.querySelector<HTMLElement>(`[data-solo-pane-id="${escaped}"] [data-slot="message-scroller"] > section`);
}

/**
 * 单栏会话切换：打开的 Tab 都留下（上限 SOLO_PANE_KEEP_ALIVE），切换只做显隐。
 * 通过被动 capture 滚动监听实时记录当前栏纯数值快照（display:none 生效后几何读数为 0），
 * 即使后台 Tab 超限被卸载，切回时仍可恢复阅读位置。
 */
export function SoloSessionPane(props: { activeSessionId: string; retainIds: readonly string[]; onFocusPane: (sessionId: string) => void }) {
	const containerRef = useRef<HTMLDivElement | null>(null);
	const activeIdRef = useRef<string>(props.activeSessionId);
	activeIdRef.current = props.activeSessionId;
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

	// 实时记录活跃栏滚动快照（passive + capture，零重渲染，避免切换 display:none 后读到 0）。
	useEffect(() => {
		const container = containerRef.current;
		if (!container) return;
		const onScroll = (event: Event) => {
			const target = event.target;
			if (!(target instanceof HTMLElement)) return;
			if (!target.matches('[data-slot="message-scroller"] > section')) return;
			const paneId = target.closest<HTMLElement>("[data-solo-pane-id]")?.dataset.soloPaneId;
			if (!paneId || paneId !== activeIdRef.current) return;
			const snapshot = computeParkedScrollSnapshot({
				scrollTop: target.scrollTop,
				scrollHeight: target.scrollHeight,
				clientHeight: target.clientHeight,
			});
			if (snapshot) parkedPaneScrollStore.save(paneId, snapshot);
		};
		container.addEventListener("scroll", onScroll, { capture: true, passive: true });
		return () => container.removeEventListener("scroll", onScroll, { capture: true });
	}, []);

	// 切回已存在非贴底快照的会话时恢复 scrollTop（首次打开无快照，保持贴底）。
	useEffect(() => {
		const snapshot = parkedPaneScrollStore.get(props.activeSessionId);
		if (!snapshot || snapshot.wasAtBottom) return;
		const frame = requestAnimationFrame(() => {
			const scroller = findPaneScroller(containerRef.current, props.activeSessionId);
			if (!scroller || scroller.scrollHeight <= scroller.clientHeight) return;
			const maxTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
			const target = Math.min(snapshot.scrollTop, maxTop);
			if (Math.abs(scroller.scrollTop - target) > 2) scroller.scrollTop = target;
		});
		return () => cancelAnimationFrame(frame);
	}, [props.activeSessionId]);

	useEffect(() => {
		mountedRef.current = ids;
		const alive = new Set(ids);
		for (const id of focusCallbacksRef.current.keys()) {
			if (!alive.has(id)) focusCallbacksRef.current.delete(id);
		}
		const keepSnapshots = new Set([...props.retainIds, props.activeSessionId]);
		parkedPaneScrollStore.prune(keepSnapshots);
	});

	return (
		<div ref={containerRef} className="flex h-full min-h-0 flex-1 flex-col">
			{ids.map((sessionId) => {
				const active = sessionId === props.activeSessionId;
				return (
					<div key={sessionId} data-solo-pane-id={sessionId} className={active ? "flex h-full min-h-0 flex-1 flex-col" : "hidden"} hidden={!active} inert={!active}>
						<ChatSessionPane sessionId={sessionId} focused={active} parked={!active} onFocusPane={getFocusCallback(sessionId)} splitPane={false} />
					</div>
				);
			})}
		</div>
	);
}
