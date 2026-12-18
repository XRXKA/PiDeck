import { useEffect, useRef, type RefObject } from "react";
import { extractWallpaperColorSampleFromRgba, setWallpaperColorSample, shouldUpdateWallpaperSample, type WallpaperColorSample } from "./wallpaperDynamicTheme";

const SAMPLE_WIDTH = 64;
const SAMPLE_HEIGHT = 36;
const VIDEO_SAMPLE_INTERVAL_MS = 2500;

function sampleMediaElement(source: HTMLVideoElement | HTMLImageElement, canvas: HTMLCanvasElement): WallpaperColorSample | null {
	const ctx = canvas.getContext("2d", { willReadFrequently: true });
	if (!ctx) return null;
	try {
		ctx.clearRect(0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT);
		ctx.drawImage(source, 0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT);
		const data = ctx.getImageData(0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT).data;
		return extractWallpaperColorSampleFromRgba(data);
	} catch {
		return null;
	}
}

function loadAndSampleImageUrl(url: string, canvas: HTMLCanvasElement, signal: { cancelled: boolean }, onSample: (sample: WallpaperColorSample) => void): void {
	const img = new Image();
	img.crossOrigin = "anonymous";
	img.onload = () => {
		if (signal.cancelled) return;
		const sample = sampleMediaElement(img, canvas);
		if (sample) onSample(sample);
	};
	img.src = url;
}

/**
 * 从 Wallpaper Engine 视频壁纸（或回退预览图）周期采样主色与亮度：
 * - 首帧前先用 preview URL 冷启动，减少打开瞬间的跳色；
 * - dynamic 模式下窗口聚焦时每 2.5s 采样一次，失焦/隐藏自动暂停；
 * - static 模式仅采样首帧一次后停止。
 */
export function useVideoWallpaperColorSampler(options: { enabled: boolean; mode: "dynamic" | "static"; playable: boolean; videoSrc: string; previewUrl: string; render: "video" | "preview" | "none"; videoRef: RefObject<HTMLVideoElement | null> }) {
	const { enabled, mode, playable, videoSrc, previewUrl, render, videoRef } = options;
	const lastSampleRef = useRef<WallpaperColorSample | null>(null);
	const canvasRef = useRef<HTMLCanvasElement | null>(null);

	useEffect(() => {
		if (!enabled || !videoSrc || render === "none") {
			lastSampleRef.current = null;
			return;
		}
		if (!canvasRef.current) {
			const c = document.createElement("canvas");
			c.width = SAMPLE_WIDTH;
			c.height = SAMPLE_HEIGHT;
			canvasRef.current = c;
		}
		const canvas = canvasRef.current;
		const signal = { cancelled: false };

		const commitSample = (next: WallpaperColorSample) => {
			if (signal.cancelled) return;
			if (!shouldUpdateWallpaperSample(lastSampleRef.current, next)) return;
			lastSampleRef.current = next;
			setWallpaperColorSample(next);
		};

		// 冷启动：在视频解码首帧前先用预览图快速取色，回退到 preview 时也走同一路径
		if (previewUrl) {
			loadAndSampleImageUrl(previewUrl, canvas, signal, commitSample);
		}

		if (render !== "video") {
			return () => {
				signal.cancelled = true;
			};
		}

		const sampleVideoNow = () => {
			const video = videoRef.current;
			if (!video || video.readyState < 2) return;
			const next = sampleMediaElement(video, canvas);
			if (next) commitSample(next);
		};

		const video = videoRef.current;
		const onLoadedData = () => sampleVideoNow();
		video?.addEventListener("loadeddata", onLoadedData);
		sampleVideoNow();

		let timer: number | undefined;
		if (mode === "dynamic" && playable) {
			timer = window.setInterval(sampleVideoNow, VIDEO_SAMPLE_INTERVAL_MS);
		}

		return () => {
			signal.cancelled = true;
			video?.removeEventListener("loadeddata", onLoadedData);
			if (timer !== undefined) window.clearInterval(timer);
		};
	}, [enabled, mode, playable, videoSrc, previewUrl, render, videoRef]);
}

/**
 * 静态背景图取色器：当启用「主题跟随壁纸」且当前为静态背景图（非视频壁纸）时提取主色。
 */
export function useStaticWallpaperColorSampler(options: { enabled: boolean; backgroundImage: string; videoWallpaperActive: boolean }) {
	const { enabled, backgroundImage, videoWallpaperActive } = options;

	useEffect(() => {
		if (!enabled) {
			setWallpaperColorSample(null);
			return;
		}
		if (videoWallpaperActive) return;
		if (!backgroundImage) {
			setWallpaperColorSample(null);
			return;
		}
		const canvas = document.createElement("canvas");
		canvas.width = SAMPLE_WIDTH;
		canvas.height = SAMPLE_HEIGHT;
		const signal = { cancelled: false };
		const url = `pideck-bg://local/${encodeURIComponent(backgroundImage)}`;
		loadAndSampleImageUrl(url, canvas, signal, (sample) => {
			if (!signal.cancelled) setWallpaperColorSample(sample);
		});
		return () => {
			signal.cancelled = true;
		};
	}, [enabled, backgroundImage, videoWallpaperActive]);
}
