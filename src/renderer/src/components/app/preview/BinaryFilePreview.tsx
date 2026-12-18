import { useAtomValue } from "jotai";
import { lazy, Suspense, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import type { ProjectFileAccessScope, ProjectFileTarget } from "../../../../../shared/types";
import { docxOpenModeAtom } from "../../../atoms/app-ui-atoms";
import { t } from "../../../i18n";
import { base64ToBytes } from "../../../utils/base64Bytes";
import { BINARY_PREVIEW_MAX_BYTES, type BinaryFilePreviewKind } from "../../../utils/binaryPreview";
import { fileLoadErrorMessage } from "../fileLoadErrorMessage";

const DocxReadonlyPreview = lazy(() => import("./DocxReadonlyPreview"));
const DocxPreview = lazy(() => import("./DocxPreview"));
const SheetPreview = lazy(() => import("./SheetPreview"));
const ArchivePreview = lazy(() => import("./ArchivePreview"));

type PreviewState = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; bytes: Uint8Array };

const MAX_CACHED_BINARY_ENTRIES = 8;
const binaryBytesCache = new Map<string, Uint8Array>();

function cacheBinaryBytes(key: string, bytes: Uint8Array): void {
	if (binaryBytesCache.has(key)) binaryBytesCache.delete(key);
	binaryBytesCache.set(key, bytes);
	while (binaryBytesCache.size > MAX_CACHED_BINARY_ENTRIES) {
		const oldest = binaryBytesCache.keys().next().value;
		if (oldest === undefined) break;
		binaryBytesCache.delete(oldest);
	}
}

export function invalidateBinaryBytesCache(keyPrefix?: string): void {
	if (!keyPrefix) {
		binaryBytesCache.clear();
		return;
	}
	for (const key of binaryBytesCache.keys()) {
		if (key.includes(keyPrefix)) binaryBytesCache.delete(key);
	}
}

/**
 * Office / 压缩包预览宿主：自己按类型读盘（带大小上限与轻量内存缓存），再把字节交给对应的
 * lazy 预览器。切换标签页时直接命中缓存字节，避免重复 IPC 读盘与 Base64 解码。
 */
export function BinaryFilePreview(props: {
	kind: Exclude<BinaryFilePreviewKind, "audio" | "video">;
	filePath: string | ProjectFileTarget;
	fileAccessScope?: ProjectFileAccessScope;
	reloadNonce?: number;
	readOnly?: boolean;
	theme?: "light" | "dark";
	zoomPercent?: number;
	onZoomChange?: (nextZoom: number) => void;
	onUserHighlightCountChange?: (count: number) => void;
	onDirtyChange?: (dirty: boolean) => void;
}) {
	const docxOpenMode = useAtomValue(docxOpenModeAtom);
	const scopeProjectId = props.fileAccessScope?.projectId;
	const pathLabel = typeof props.filePath === "string" ? props.filePath : props.filePath.relativePath;
	const targetKey = typeof props.filePath === "string" ? props.filePath : `${props.filePath.projectId}:${props.filePath.relativePath}`;
	const cacheKey = `${props.kind}:${targetKey}:${scopeProjectId ?? ""}`;

	const [state, setState] = useState<PreviewState>(() => {
		const cached = binaryBytesCache.get(cacheKey);
		return cached ? { status: "ready", bytes: cached } : { status: "loading" };
	});

	useEffect(() => {
		if (!props.reloadNonce) {
			const cached = binaryBytesCache.get(cacheKey);
			if (cached) {
				setState({ status: "ready", bytes: cached });
				return;
			}
		} else {
			binaryBytesCache.delete(cacheKey);
		}
		let cancelled = false;
		setState({ status: "loading" });
		const readBinary = window.piDesktop?.files?.readBase64;
		if (!readBinary) {
			setState({ status: "error", message: t("editor.previewUnavailable") });
			return;
		}
		void (async () => {
			try {
				const maxBytes = BINARY_PREVIEW_MAX_BYTES[props.kind];
				const base64 = await readBinary(props.filePath, maxBytes, props.fileAccessScope);
				if (cancelled) return;
				if (!base64) {
					setState({ status: "error", message: t("editor.previewFailed", { error: t("editor.fileNotFound", { path: pathLabel }) }) });
					return;
				}
				const bytes = base64ToBytes(base64);
				cacheBinaryBytes(cacheKey, bytes);
				setState({ status: "ready", bytes });
			} catch (e) {
				if (!cancelled) setState({ status: "error", message: fileLoadErrorMessage(e) });
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [props.kind, cacheKey, targetKey, scopeProjectId, props.reloadNonce]);

	if (state.status === "loading") {
		return (
			<div className="file-diff-loading">
				<span className="inline-flex items-center gap-2">
					<Loader2 size={14} className="animate-pideck-spin" aria-hidden="true" />
					{t("common.loading")}
				</span>
			</div>
		);
	}
	if (state.status === "error") return <div className="file-diff-error">{state.message}</div>;

	const fallback = (
		<div className="file-diff-loading">
			<span className="inline-flex items-center gap-2">
				<Loader2 size={14} className="animate-pideck-spin" aria-hidden="true" />
				{t("common.loading")}
			</span>
		</div>
	);
	return (
		<Suspense fallback={fallback}>
			{props.kind === "docx" ? (
				docxOpenMode === "edit" ? (
					<DocxPreview bytes={state.bytes} filePath={props.filePath} fileAccessScope={props.fileAccessScope} readOnly={props.readOnly} theme={props.theme} onDirtyChange={props.onDirtyChange} />
				) : (
					<DocxReadonlyPreview bytes={state.bytes} zoomPercent={props.zoomPercent} onZoomChange={props.onZoomChange} onUserHighlightCountChange={props.onUserHighlightCountChange} />
				)
			) : props.kind === "spreadsheet" ? (
				<SheetPreview bytes={state.bytes} />
			) : props.kind === "archive" ? (
				<ArchivePreview bytes={state.bytes} />
			) : null}
		</Suspense>
	);
}
