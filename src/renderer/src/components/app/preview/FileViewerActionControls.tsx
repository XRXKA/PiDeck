import { Eraser, Highlighter, Search, ZoomIn, ZoomOut } from "lucide-react";
import { t } from "../../../i18n";
import { cn } from "../../../lib/utils";
import { Button } from "../../ui-shadcn/button";
import { FILE_VIEWER_ZOOM_MAX, FILE_VIEWER_ZOOM_MIN, stepViewerZoom } from "./fileViewerZoom";

export type FileViewerActionControlsProps = {
	canSearch: boolean;
	searchActive?: boolean;
	onSearch: () => void;
	canZoom: boolean;
	zoomPercent: number;
	onZoomChange: (nextZoom: number) => void;
	canHighlight: boolean;
	userHighlightCount: number;
	onToggleSelectionHighlight: () => void;
	onClearHighlights: () => void;
};

/**
 * 文件查看器顶栏增强控件：搜索、缩放（70%~200%）、阅读高亮。
 * 独立成子组件，避免膨胀 FileDiffViewer 体积。
 */
export function FileViewerActionControls(props: FileViewerActionControlsProps) {
	const { canSearch, searchActive, onSearch, canZoom, zoomPercent, onZoomChange, canHighlight, userHighlightCount, onToggleSelectionHighlight, onClearHighlights } = props;

	return (
		<>
			{canSearch && (
				<Button variant="ghost" size="icon-sm" title={t("editor.search")} aria-label={t("editor.search")} aria-pressed={searchActive} className={cn(searchActive && "text-foreground bg-muted/60")} onClick={onSearch} data-testid="file-viewer-search-btn">
					<Search size={15} />
				</Button>
			)}
			{canHighlight && (
				<>
					<Button variant="ghost" size="icon-sm" title={t("editor.highlightSelection")} aria-label={t("editor.highlightSelection")} onMouseDown={(event) => event.preventDefault()} onClick={onToggleSelectionHighlight} data-testid="file-viewer-highlight-btn">
						<Highlighter size={15} />
					</Button>
					{userHighlightCount > 0 && (
						<Button variant="ghost" size="icon-sm" title={t("editor.clearHighlights")} aria-label={t("editor.clearHighlights")} onClick={onClearHighlights} data-testid="file-viewer-clear-highlights-btn">
							<Eraser size={15} />
						</Button>
					)}
				</>
			)}
			{canZoom && (
				<div className="inline-flex items-center gap-0.5" role="group" aria-label={t("editor.zoomControls")}>
					<Button variant="ghost" size="icon-sm" title={t("editor.zoomOut")} aria-label={t("editor.zoomOut")} disabled={zoomPercent <= FILE_VIEWER_ZOOM_MIN} onClick={() => onZoomChange(stepViewerZoom(zoomPercent, -1))} data-testid="file-viewer-zoom-out">
						<ZoomOut size={14} />
					</Button>
					<Button variant="ghost" size="xs" className="h-6 min-w-10 px-1 text-caption tabular-nums text-muted-foreground hover:text-foreground" title={t("editor.zoomReset")} aria-label={t("editor.zoomReset")} onClick={() => onZoomChange(100)} data-testid="file-viewer-zoom-reset">
						{zoomPercent}%
					</Button>
					<Button variant="ghost" size="icon-sm" title={t("editor.zoomIn")} aria-label={t("editor.zoomIn")} disabled={zoomPercent >= FILE_VIEWER_ZOOM_MAX} onClick={() => onZoomChange(stepViewerZoom(zoomPercent, 1))} data-testid="file-viewer-zoom-in">
						<ZoomIn size={14} />
					</Button>
				</div>
			)}
		</>
	);
}
