import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { setToasterReady } from "../../utils/notice";
// 弹窗本体单文件：它 import MarkdownStream，与 notice-toast 同文件会形成循环 import
import { NoticeDetailsDialog } from "./notice-details-dialog";
import { setNoticeDetailsOpener, type NoticeDetailsPayload } from "./notice-toast";

/**
 * 全局 Toaster（#115）：sonner 官方组件，只承担堆叠/定位/时长/主题跟随，
 * 单条 toast 的具体外观由 notice.ts 经 toast.custom 渲染的自定义卡片（NoticeToastCard）承担。
 * 主题跟随应用 dataset.theme（应用主题独立于系统主题，不能用 sonner 的 "system" 模式）。
 *
 * portal 到 body：sonner 自身不 portal，而 #root 带 position:relative + z-index:1
 * （层叠上下文），Radix Dialog/Sheet 却 portal 到 body——toast 留在 #root 内会被
 * 弹窗整体盖住（曾现：设置弹窗内 toast 显示到下层图层）。挂到 body 后 z-index
 * 999999999 与弹窗（--z-dialog: 950）同级比较，永远置顶。
 */

export function Toaster() {
	// 通知已统一收进左下角「通知」中心（不再在右上角弹 toast），此处保留详情弹窗宿主与挂载标记。
	useEffect(() => {
		setToasterReady(true);
		return () => setToasterReady(false);
	}, []);
	// 长文本「查看详情」弹窗宿主：挂在 Toaster 层（常驻）。
	const [details, setDetails] = useState<NoticeDetailsPayload | null>(null);
	useEffect(() => {
		setNoticeDetailsOpener(setDetails);
		return () => setNoticeDetailsOpener(null);
	}, []);
	return createPortal(
		<NoticeDetailsDialog
			payload={details}
			onOpenChange={(open) => {
				if (!open) setDetails(null);
			}}
		/>,
		document.body,
	);
}
