import { argbFromHex, Contrast, Hct, hexFromArgb, QuantizerCelebi, Score } from "@material/material-color-utilities";

export type WallpaperColorSample = {
	/** 从壁纸提取的代表主色（ARGB 32-bit 整数） */
	seedArgb: number;
	/** 壁纸整体感知亮度（0–100，对应 CIE L* / HCT Tone） */
	averageTone: number;
};

let currentWallpaperColorSample: WallpaperColorSample | null = null;
const wallpaperColorListeners = new Set<(sample: WallpaperColorSample | null) => void>();

/** 读取当前全局壁纸采样主色与亮度。 */
export function getWallpaperColorSample(): WallpaperColorSample | null {
	return currentWallpaperColorSample;
}

/** 更新全局壁纸采样主色并通知外观层刷新。 */
export function setWallpaperColorSample(sample: WallpaperColorSample | null): void {
	if (currentWallpaperColorSample === sample) return;
	currentWallpaperColorSample = sample;
	for (const listener of wallpaperColorListeners) listener(sample);
}

/** 订阅全局壁纸采样主色变化。 */
export function subscribeWallpaperColorSample(listener: (sample: WallpaperColorSample | null) => void): () => void {
	wallpaperColorListeners.add(listener);
	return () => {
		wallpaperColorListeners.delete(listener);
	};
}

const FALLBACK_SEED_ARGB = 0xff4a7854;
const SAMPLE_MIN_ALPHA = 128;

function srgbChannelToLinear(channel: number): number {
	const v = channel / 255;
	return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

function luminanceToTone(y: number): number {
	const clamped = Math.min(1, Math.max(0, y));
	const f = clamped > 0.008856 ? Math.cbrt(clamped) : 7.787 * clamped + 16 / 116;
	return Math.min(100, Math.max(0, 116 * f - 16));
}

function circularHueDistance(a: number, b: number): number {
	const diff = Math.abs(a - b) % 360;
	return diff > 180 ? 360 - diff : diff;
}

function hctHex(hue: number, chroma: number, tone: number): string {
	return hexFromArgb(Hct.from(((hue % 360) + 360) % 360, Math.max(0, chroma), Math.min(100, Math.max(0, tone))).toInt());
}

function hctRgba(hue: number, chroma: number, tone: number, alpha: number): string {
	const argb = Hct.from(((hue % 360) + 360) % 360, Math.max(0, chroma), Math.min(100, Math.max(0, tone))).toInt();
	const r = (argb >> 16) & 0xff;
	const g = (argb >> 8) & 0xff;
	const b = argb & 0xff;
	return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * 从 RGBA 像素缓冲区提取主色与整体感知亮度（使用 Material You Celebi 量化 + Score 评分）。
 * 离屏 canvas 建议缩放到 64×36，单次耗时 < 2ms。
 */
export function extractWallpaperColorSampleFromRgba(rgba: Uint8ClampedArray, stride = 1): WallpaperColorSample | null {
	const step = Math.max(1, Math.floor(stride)) * 4;
	const pixels: number[] = [];
	let luminanceSum = 0;

	for (let i = 0; i + 3 < rgba.length; i += step) {
		const a = rgba[i + 3];
		if (a < SAMPLE_MIN_ALPHA) continue;
		const r = rgba[i];
		const g = rgba[i + 1];
		const b = rgba[i + 2];
		pixels.push(((0xff << 24) | (r << 16) | (g << 8) | b) >>> 0);
		luminanceSum += 0.2126 * srgbChannelToLinear(r) + 0.7152 * srgbChannelToLinear(g) + 0.0722 * srgbChannelToLinear(b);
	}

	if (pixels.length === 0) return null;
	const quantized = QuantizerCelebi.quantize(pixels, 32);
	const ranked = Score.score(quantized, { desired: 1, fallbackColorARGB: FALLBACK_SEED_ARGB });
	const seedArgb = (ranked[0] ?? FALLBACK_SEED_ARGB) >>> 0;
	const averageTone = luminanceToTone(luminanceSum / pixels.length);
	return { seedArgb, averageTone };
}

/**
 * 迟滞阈值判断：过滤视频微小画面抖动，只在主色或亮度发生显著变化时更新主题，避免频闪。
 */
export function shouldUpdateWallpaperSample(prev: WallpaperColorSample | null, next: WallpaperColorSample): boolean {
	if (!prev) return true;
	const prevHct = Hct.fromInt(prev.seedArgb);
	const nextHct = Hct.fromInt(next.seedArgb);
	const hueMoved = (prevHct.chroma >= 8 || nextHct.chroma >= 8) && circularHueDistance(prevHct.hue, nextHct.hue) > 12;
	const chromaMoved = Math.abs(prevHct.chroma - nextHct.chroma) > 12;
	const toneMoved = Math.abs(prev.averageTone - next.averageTone) > 8;
	return hueMoved || chromaMoved || toneMoved;
}

/**
 * 根据壁纸亮度解析有效明暗模式：
 * - autoScheme=false 时始终保持用户当前明暗；
 * - autoScheme=true 时采用 46~58 滞回带，避免中间亮度视频在亮/暗之间反复横跳。
 */
export function resolveWallpaperEffectiveDark(sample: WallpaperColorSample | null, fallbackIsDark: boolean, autoScheme: boolean): boolean {
	if (!autoScheme || !sample) return fallbackIsDark;
	if (sample.averageTone >= 58) return false;
	if (sample.averageTone <= 46) return true;
	return fallbackIsDark;
}

/**
 * 计算两个 Hex 颜色在 HCT Tone 上的 WCAG 对比度（用于测试与守卫）。
 */
export function contrastRatioOfHex(hexA: string, hexB: string): number {
	const toneA = Hct.fromInt(argbFromHex(hexA)).tone;
	const toneB = Hct.fromInt(argbFromHex(hexB)).tone;
	return Contrast.ratioOfTones(toneA, toneB);
}

/**
 * 基于壁纸主色生成温和、且文字与壁纸形成柔和反差对比的 PiDeck 主题 token：
 * - 表面底色沿壁纸主色相压低彩度（Chroma 5~11），承托壁纸氛围；
 * - 文字与强调色采用相对/互补偏转色相（H + 165°）+ 低饱和柔化，既与壁纸拉开色温层次又不刺眼；
 * - 所有正文/次级文字均通过 HCT Tone 差值硬保障高可读性（正文 ≥ 7:1，次级 ≥ 4.5:1）。
 */
export function buildWallpaperDynamicTokens(seedArgb: number, isDark: boolean): Record<string, string> {
	const seedHct = Hct.fromInt(seedArgb);
	const baseHue = seedHct.hue;
	const seedChroma = seedHct.chroma;
	const isAchromatic = seedChroma < 6;
	const contrastHue = (baseHue + 165) % 360;
	// 彩度平滑衰减：低饱和壁纸（chroma 6~18，如暗灰蓝/冷紫灰）不再被当作高饱和壁纸
	// 强行注入高彩度底色与暖黄互补文字，避免暗底泛灰发脏；高饱和壁纸保持原有柔化互补对比。
	const surfaceChromaScale = isAchromatic ? 0.25 : Math.min(1, 0.25 + ((seedChroma - 6) / 18) * 0.75);
	const textChromaScale = isAchromatic ? 0.2 : Math.min(1, 0.2 + ((seedChroma - 6) / 22) * 0.8);
	const accentChroma = isAchromatic ? 22 : Math.round(22 + Math.min(1, (seedChroma - 6) / 24) * 20);
	const accentStrongChroma = isAchromatic ? 28 : Math.round(28 + Math.min(1, (seedChroma - 6) / 24) * 20);

	if (isDark) {
		// 暗底 tone 对齐经典暗色 #121212（HCT tone 5.5）：壁纸模式下 bgApp 会作为全屏半透明基色，
		// 过高的 tone（如 9）会在视频/图片上蒙出一层灰雾。
		const bgApp = hctHex(baseHue, 6 * surfaceChromaScale, 5.5);
		const bgSidebar = hctHex(baseHue, 7 * surfaceChromaScale, 7);
		const bgPanel = hctHex(baseHue, 6 * surfaceChromaScale, 7.5);
		const bgPage = hctHex(baseHue, 6 * surfaceChromaScale, 6.5);
		const bgPageRaised = hctHex(baseHue, 6 * surfaceChromaScale, 8);
		const bgPopover = hctHex(baseHue, 7 * surfaceChromaScale, 12);
		const bgInput = hctHex(baseHue, 6 * surfaceChromaScale, 8);
		const bgMuted = hctHex(baseHue, 7 * surfaceChromaScale, 13);
		const bgHover = hctHex(baseHue, 8 * surfaceChromaScale, 17);
		const bgActive = hctHex(baseHue, 9 * surfaceChromaScale, 21);

		const textPrimary = hctHex(contrastHue, 6 * textChromaScale, 96);
		const textSecondary = hctHex(contrastHue, 7 * textChromaScale, 89);
		const textTertiary = hctHex(contrastHue, 7 * textChromaScale, 82);
		const textFaint = hctHex(contrastHue, 6 * textChromaScale, 74);
		const textInverse = hctHex(baseHue, 5 * surfaceChromaScale, 7);

		const accent = hctHex(contrastHue, accentChroma, 76);
		const accentStrong = hctHex(contrastHue, accentStrongChroma, 84);
		const accentSoft = hctHex(contrastHue, 22 * textChromaScale, 24);
		const primaryForeground = hctHex(contrastHue, 16 * textChromaScale, 14);

		return {
			"--color-bg-app": bgApp,
			"--color-bg-sidebar": bgSidebar,
			"--color-bg-panel": bgPanel,
			"--color-bg-page": bgPage,
			"--color-bg-page-raised": bgPageRaised,
			"--color-bg-popover": bgPopover,
			"--color-bg-input": bgInput,
			"--color-bg-muted": bgMuted,
			"--color-bg-hover": bgHover,
			"--color-bg-active": bgActive,
			"--color-background": bgApp,
			"--color-card": bgPanel,
			"--color-chat-card-bg": hctHex(baseHue, 6 * surfaceChromaScale, 9),
			"--color-chat-muted-bg": bgMuted,
			"--color-chat-control-bg": hctHex(baseHue, 7 * surfaceChromaScale, 15),
			"--color-chat-table-bg": hctHex(baseHue, 6 * surfaceChromaScale, 8),
			"--color-text-primary": textPrimary,
			"--color-text-secondary": textSecondary,
			"--color-text-tertiary": textTertiary,
			"--color-text-faint": textFaint,
			"--color-text-inverse": textInverse,
			"--color-foreground": textPrimary,
			"--color-muted-foreground": textTertiary,
			"--color-accent": accent,
			"--color-accent-strong": accentStrong,
			"--color-accent-soft": accentSoft,
			"--color-primary": accent,
			"--color-primary-foreground": primaryForeground,
			"--color-border-subtle": hctRgba(contrastHue, 8 * textChromaScale, 90, 0.12),
			"--color-border-default": hctRgba(contrastHue, 8 * textChromaScale, 90, 0.18),
			"--color-border-strong": hctRgba(contrastHue, 10 * textChromaScale, 92, 0.26),
		};
	}

	const bgApp = hctHex(baseHue, 6 * surfaceChromaScale, 97);
	const bgSidebar = hctHex(baseHue, 8 * surfaceChromaScale, 93);
	const bgPanel = hctHex(baseHue, 5 * surfaceChromaScale, 98);
	const bgPage = hctHex(baseHue, 6 * surfaceChromaScale, 96);
	const bgPageRaised = hctHex(baseHue, 5 * surfaceChromaScale, 98);
	const bgPopover = hctHex(baseHue, 5 * surfaceChromaScale, 99);
	const bgInput = hctHex(baseHue, 5 * surfaceChromaScale, 99);
	const bgMuted = hctHex(baseHue, 8 * surfaceChromaScale, 92);
	const bgHover = hctHex(baseHue, 9 * surfaceChromaScale, 89);
	const bgActive = hctHex(baseHue, 11 * surfaceChromaScale, 85);

	const textPrimary = hctHex(contrastHue, 12 * textChromaScale, 14);
	const textSecondary = hctHex(contrastHue, 14 * textChromaScale, 28);
	const textTertiary = hctHex(contrastHue, 14 * textChromaScale, 38);
	const textFaint = hctHex(contrastHue, 10 * textChromaScale, 50);
	const textInverse = hctHex(baseHue, 4 * surfaceChromaScale, 98);

	const accent = hctHex(contrastHue, accentChroma, 38);
	const accentStrong = hctHex(contrastHue, accentStrongChroma, 30);
	const accentSoft = hctHex(contrastHue, 22 * textChromaScale, 90);
	const primaryForeground = hctHex(contrastHue, 8 * textChromaScale, 98);

	return {
		"--color-bg-app": bgApp,
		"--color-bg-sidebar": bgSidebar,
		"--color-bg-panel": bgPanel,
		"--color-bg-page": bgPage,
		"--color-bg-page-raised": bgPageRaised,
		"--color-bg-popover": bgPopover,
		"--color-bg-input": bgInput,
		"--color-bg-muted": bgMuted,
		"--color-bg-hover": bgHover,
		"--color-bg-active": bgActive,
		"--color-background": bgApp,
		"--color-card": bgPanel,
		"--color-chat-card-bg": bgPanel,
		"--color-chat-muted-bg": hctHex(baseHue, 7 * surfaceChromaScale, 94),
		"--color-chat-control-bg": bgMuted,
		"--color-chat-table-bg": bgPanel,
		"--color-text-primary": textPrimary,
		"--color-text-secondary": textSecondary,
		"--color-text-tertiary": textTertiary,
		"--color-text-faint": textFaint,
		"--color-text-inverse": textInverse,
		"--color-foreground": textPrimary,
		"--color-muted-foreground": textTertiary,
		"--color-accent": accent,
		"--color-accent-strong": accentStrong,
		"--color-accent-soft": accentSoft,
		"--color-primary": accent,
		"--color-primary-foreground": primaryForeground,
		"--color-border-subtle": hctRgba(contrastHue, 12 * textChromaScale, 20, 0.12),
		"--color-border-default": hctRgba(contrastHue, 12 * textChromaScale, 20, 0.18),
		"--color-border-strong": hctRgba(contrastHue, 14 * textChromaScale, 18, 0.25),
	};
}
