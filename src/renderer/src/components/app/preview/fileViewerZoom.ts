export const FILE_VIEWER_ZOOM_MIN = 70;
export const FILE_VIEWER_ZOOM_MAX = 200;
export const FILE_VIEWER_ZOOM_STEP = 10;

/** 钳制并步进文件查看器缩放百分比（70%~200%）。 */
export function stepViewerZoom(currentZoom: number, deltaSteps: number): number {
	const next = currentZoom + deltaSteps * FILE_VIEWER_ZOOM_STEP;
	return Math.min(FILE_VIEWER_ZOOM_MAX, Math.max(FILE_VIEWER_ZOOM_MIN, next));
}
