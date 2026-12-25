import { useEffect, useMemo, useRef, useState } from "react";
import { useAtomValue, useSetAtom } from "jotai";
import { Send, TriangleAlert, X } from "lucide-react";
import { encodeHtmlPreviewUrl, MAX_HTML_PREVIEW_ERRORS, readHtmlPreviewError, readHtmlPreviewOpenRequest, withPreviewLinkBridge, type HtmlPreviewErrorReport } from "../../../../../shared/htmlPreview";
import { currentSessionIdAtom } from "../../../atoms";
import { sessionDraftByIdAtom, setSessionDraftAtom } from "../../../atoms/composer-atoms";
import { desktopApi } from "../../../desktopApi";
import { t } from "../../../i18n";
import { writeClipboard } from "../../../utils/clipboard";
import { showNotice } from "../../../utils/notice";
import { Button } from "../../ui-shadcn/button";

/**
 * 预览里的外链统一走宿主出口：与 markdown 正文、公告同一条链路（主进程 openExternalUrl
 * 只放行 http/https，forceSystem 落系统浏览器，否则按 linkOpenMode 选内置浏览器）。
 * 必须是模块级稳定引用：内联箭头函数会打破 MarkdownStream 的 memo → 整篇重解析。
 */
export function openPreviewExternal(url: string, forceSystem?: boolean): void {
	void desktopApi.app.openExternal(url, forceSystem).catch(() => undefined);
}

function errorKey(report: HtmlPreviewErrorReport): string {
	return `${report.kind}:${report.message}:${report.line ?? 0}`;
}

function formatPreviewErrorsPrompt(errors: readonly HtmlPreviewErrorReport[]): string {
	const lines = errors.map((item) => {
		const loc = item.line ? ` (line ${item.line}${item.col ? `:${item.col}` : ""})` : "";
		return `- [${item.kind}]${loc} ${item.message}`;
	});
	return `<html-preview-errors>\n${lines.join("\n")}\n</html-preview-errors>`;
}

/**
 * HTML previews intentionally use an opaque-origin iframe. This restores the
 * dev preview interaction without giving project HTML the renderer's origin,
 * Electron bridge, popups, or file-system navigation privileges.
 *
 * 桥接消息严格限定为外链打开与只读错误报告（见 docs/host-boundaries.md），
 * 宿主始终校验 event.source === frameRef.current?.contentWindow。
 */
export function HtmlPreview({ content, onOpenExternal }: { content: string; onOpenExternal: (url: string, forceSystem?: boolean) => void }) {
	// 走 pideck-html: 协议而非 srcDoc：srcdoc 会继承主窗口 CSP，把文件里的内联脚本整段拦掉（#377）。
	const src = useMemo(() => encodeHtmlPreviewUrl(withPreviewLinkBridge(content)), [content]);
	const frameRef = useRef<HTMLIFrameElement | null>(null);
	const [errors, setErrors] = useState<HtmlPreviewErrorReport[]>([]);
	const [panelOpen, setPanelOpen] = useState(false);
	const currentSessionId = useAtomValue(currentSessionIdAtom);
	const draftsById = useAtomValue(sessionDraftByIdAtom);
	const setSessionDraft = useSetAtom(setSessionDraftAtom);

	useEffect(() => {
		setErrors([]);
		setPanelOpen(false);
	}, [content]);

	useEffect(() => {
		const handleMessage = (event: MessageEvent) => {
			if (event.source !== frameRef.current?.contentWindow) return;
			const request = readHtmlPreviewOpenRequest(event.data);
			if (request) {
				onOpenExternal(request.url, request.forceSystem);
				return;
			}
			const errorReport = readHtmlPreviewError(event.data);
			if (!errorReport) return;
			setErrors((prev) => {
				if (prev.length >= MAX_HTML_PREVIEW_ERRORS) return prev;
				const key = errorKey(errorReport);
				if (prev.some((item) => errorKey(item) === key)) return prev;
				return [...prev, errorReport];
			});
		};
		window.addEventListener("message", handleMessage);
		return () => window.removeEventListener("message", handleMessage);
	}, [onOpenExternal]);

	const handleSendErrors = async () => {
		if (errors.length === 0) return;
		const payload = formatPreviewErrorsPrompt(errors);
		if (currentSessionId) {
			const existing = draftsById[currentSessionId] ?? "";
			setSessionDraft({ sessionId: currentSessionId, value: [existing.trim(), payload].filter(Boolean).join("\n\n") });
			showNotice(t("editor.htmlPreviewErrorsSent", { count: errors.length }), 2500);
		} else {
			await writeClipboard(payload);
			showNotice(t("editor.htmlPreviewErrorsCopied", { count: errors.length }), 2500);
		}
		setPanelOpen(false);
	};

	const source = src ? { src } : { srcDoc: content };
	return (
		<div className="relative h-full w-full">
			<iframe ref={frameRef} className="h-full w-full border-0 bg-[var(--color-bg-panel)]" {...source} title={t("editor.htmlPreview")} sandbox="allow-scripts allow-forms" referrerPolicy="no-referrer" style={{ width: "100%", height: "100%", border: "none" }} />
			{errors.length > 0 ? (
				<div className="absolute right-3 bottom-3 z-10 flex flex-col items-end gap-1.5" data-testid="html-preview-errors">
					{panelOpen ? (
						<div className="w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-md border border-border bg-background/95 shadow-lg backdrop-blur">
							<div className="flex items-center justify-between gap-2 border-b border-border/60 px-2.5 py-1.5 text-caption">
								<span className="font-medium text-destructive">{t("editor.htmlPreviewErrorsTitle", { count: errors.length })}</span>
								<div className="flex items-center gap-1">
									<Button variant="ghost" size="xs" className="h-6 px-1.5 text-micro" onClick={() => setErrors([])}>
										{t("common.clear")}
									</Button>
									<Button variant="ghost" size="icon-xs" className="size-6" onClick={() => setPanelOpen(false)} aria-label={t("common.close")}>
										<X size={12} aria-hidden="true" />
									</Button>
								</div>
							</div>
							<ul className="max-h-44 divide-y divide-border/40 overflow-y-auto px-2.5 py-1 text-micro">
								{errors.map((item) => (
									<li key={errorKey(item)} className="py-1 font-mono text-foreground/90 break-words">
										<span className="mr-1 text-destructive">[{item.kind}]</span>
										{item.line ? <span className="mr-1 text-muted-foreground">L{item.line}:</span> : null}
										{item.message}
									</li>
								))}
							</ul>
							<div className="flex justify-end border-t border-border/60 px-2.5 py-1.5">
								<Button variant="default" size="xs" className="h-6 gap-1 px-2 text-caption" onClick={() => void handleSendErrors()}>
									<Send size={11} aria-hidden="true" />
									{t("editor.htmlPreviewErrorsSend")}
								</Button>
							</div>
						</div>
					) : null}
					<button type="button" className="inline-flex items-center gap-1 rounded-full border border-destructive/40 bg-background/95 px-2.5 py-1 text-micro font-medium text-destructive shadow-sm hover:bg-[var(--color-danger-soft)]" onClick={() => setPanelOpen((open) => !open)}>
						<TriangleAlert size={12} aria-hidden="true" />
						{t("editor.htmlPreviewErrorsBadge", { count: errors.length })}
					</button>
				</div>
			) : null}
		</div>
	);
}
