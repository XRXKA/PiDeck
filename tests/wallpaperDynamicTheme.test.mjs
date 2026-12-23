import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { build } from "esbuild";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

const require = createRequire(import.meta.url);
const { argbFromHex, Hct } = require("@material/material-color-utilities");

const { buildWallpaperDynamicTokens, contrastRatioOfHex, extractWallpaperColorSampleFromRgba, resolveWallpaperEffectiveDark, shouldUpdateWallpaperSample } = loadTsCommonJs("src/renderer/src/hooks/appearance/wallpaperDynamicTheme.ts");

function solidRgba(r, g, b, count = 64) {
	const buf = new Uint8ClampedArray(count * 4);
	for (let i = 0; i < count; i++) {
		buf[i * 4] = r;
		buf[i * 4 + 1] = g;
		buf[i * 4 + 2] = b;
		buf[i * 4 + 3] = 255;
	}
	return buf;
}

test("extractWallpaperColorSampleFromRgba extracts dominant color and perceived brightness", () => {
	const darkBlue = extractWallpaperColorSampleFromRgba(solidRgba(16, 48, 120));
	assert.ok(darkBlue);
	assert.ok(darkBlue.averageTone < 35, `expected dark tone, got ${darkBlue.averageTone}`);

	const brightYellow = extractWallpaperColorSampleFromRgba(solidRgba(250, 236, 150));
	assert.ok(brightYellow);
	assert.ok(brightYellow.averageTone > 80, `expected bright tone, got ${brightYellow.averageTone}`);

	const transparent = new Uint8ClampedArray(16);
	assert.equal(extractWallpaperColorSampleFromRgba(transparent), null);
});

test("buildWallpaperDynamicTokens guarantees readable contrast across extreme wallpaper seeds", () => {
	const seeds = ["#e11d48", "#16a34a", "#2563eb", "#eab308", "#9333ea", "#09090b", "#fafafa", "#808080"];
	for (const hex of seeds) {
		const argb = argbFromHex(hex);
		for (const isDark of [false, true]) {
			const tokens = buildWallpaperDynamicTokens(argb, isDark);
			const primaryRatio = contrastRatioOfHex(tokens["--color-text-primary"], tokens["--color-bg-panel"]);
			const secondaryRatio = contrastRatioOfHex(tokens["--color-text-secondary"], tokens["--color-bg-panel"]);
			const tertiaryRatio = contrastRatioOfHex(tokens["--color-text-tertiary"], tokens["--color-bg-panel"]);
			const buttonRatio = contrastRatioOfHex(tokens["--color-primary-foreground"], tokens["--color-primary"]);

			assert.ok(primaryRatio >= 7, `${hex} (dark=${isDark}) primary contrast ${primaryRatio} < 7`);
			assert.ok(secondaryRatio >= 7, `${hex} (dark=${isDark}) secondary contrast ${secondaryRatio} < 7`);
			assert.ok(tertiaryRatio >= 4.5, `${hex} (dark=${isDark}) tertiary contrast ${tertiaryRatio} < 4.5`);
			assert.ok(buttonRatio >= 4.5, `${hex} (dark=${isDark}) button contrast ${buttonRatio} < 4.5`);
		}
	}

	// Chromatic wallpaper shifts text hue away from wallpaper hue for soft contrast
	const blueTokens = buildWallpaperDynamicTokens(argbFromHex("#2563eb"), true);
	const bgHue = Hct.fromInt(argbFromHex(blueTokens["--color-bg-panel"])).hue;
	const textHue = Hct.fromInt(argbFromHex(blueTokens["--color-text-primary"])).hue;
	const diff = Math.abs(bgHue - textHue) % 360;
	const angularDiff = diff > 180 ? 360 - diff : diff;
	assert.ok(angularDiff >= 90, `expected contrasting text hue vs wallpaper, got ΔH=${angularDiff}`);
});

test("shouldUpdateWallpaperSample suppresses minor jitter and reacts to meaningful changes", () => {
	const base = { seedArgb: argbFromHex("#2563eb"), averageTone: 40 };
	const jitter = { seedArgb: argbFromHex("#2765ed"), averageTone: 42 };
	const shifted = { seedArgb: argbFromHex("#d97706"), averageTone: 42 };
	const brighter = { seedArgb: argbFromHex("#2563eb"), averageTone: 60 };

	assert.equal(shouldUpdateWallpaperSample(null, base), true);
	assert.equal(shouldUpdateWallpaperSample(base, jitter), false);
	assert.equal(shouldUpdateWallpaperSample(base, shifted), true);
	assert.equal(shouldUpdateWallpaperSample(base, brighter), true);
});

test("resolveWallpaperEffectiveDark respects autoScheme toggle and mid-tone deadband", () => {
	const bright = { seedArgb: argbFromHex("#facc15"), averageTone: 75 };
	const dark = { seedArgb: argbFromHex("#1e293b"), averageTone: 22 };
	const mid = { seedArgb: argbFromHex("#64748b"), averageTone: 52 };

	assert.equal(resolveWallpaperEffectiveDark(bright, true, false), true);
	assert.equal(resolveWallpaperEffectiveDark(dark, false, false), false);
	assert.equal(resolveWallpaperEffectiveDark(bright, true, true), false);
	assert.equal(resolveWallpaperEffectiveDark(dark, false, true), true);
	assert.equal(resolveWallpaperEffectiveDark(mid, true, true), true);
	assert.equal(resolveWallpaperEffectiveDark(mid, false, true), false);
});

test("every dynamic wallpaper background token is made translucent at runtime", async () => {
	const stubs = {
		react: `export const useRef = (v) => ({ current: v });
export const useState = (v) => [typeof v === "function" ? v() : v, () => {}];
export const useReducer = (_r, v) => [v, () => {}];
export const useEffect = (fn) => { fn(); };
export const useLayoutEffect = (fn) => { fn(); };`,
		themeAppearance: `export const applyAppearanceAttributes = (root, s) => { root.dataset.theme = s.theme; };`,
		themeSchedule: `export const resolveAppColorScheme = ({ theme }) => theme; export const msUntilNextThemeBoundary = () => 1e9;`,
		i18n: `export const ensureI18nLocale = async () => {}; export const isI18nLocaleLoaded = () => true; export const setI18nLocale = () => {}; export const resolveLocale = () => "zh-CN";`,
		appearanceTransition: `export const applyAppearanceWithTransition = ({ apply }) => apply();`,
		useWallpaperColorSampler: `export const useStaticWallpaperColorSampler = () => {};`,
	};
	const result = await build({
		entryPoints: ["src/renderer/src/hooks/appearance/useAppAppearance.ts"],
		bundle: true,
		write: false,
		format: "esm",
		platform: "neutral",
		logLevel: "silent",
		plugins: [
			{
				name: "stubs",
				setup(b) {
					b.onResolve({ filter: /^react$|themeAppearance$|themeSchedule$|i18n$|appearanceTransition$|useWallpaperColorSampler$/ }, (args) => ({ path: args.path, namespace: "stub" }));
					b.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({ contents: stubs[Object.keys(stubs).find((k) => args.path === k || args.path.endsWith(k))], loader: "js" }));
				},
			},
		],
	});
	const mod = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`);
	for (const isDark of [false, true]) {
		const inline = new Map();
		const tokens = buildWallpaperDynamicTokens(argbFromHex("#2563eb"), isDark);
		const sheet = new Map(Object.entries(tokens));
		const root = { dataset: {}, lang: "", style: { setProperty: (k, v) => inline.set(k, v), removeProperty: (k) => inline.delete(k), getPropertyValue: (k) => inline.get(k) ?? "" } };
		globalThis.window = { matchMedia: () => ({ matches: isDark }), setTimeout, clearTimeout };
		globalThis.document = { documentElement: root };
		globalThis.getComputedStyle = () => ({ getPropertyValue: (k) => inline.get(k) ?? sheet.get(k) ?? "" });
		mod.useAppAppearance({
			settings: {
				theme: isDark ? "dark" : "light",
				themePalette: "classic-green",
				customThemeOverrides: {},
				backgroundImage: "bg.png",
				backgroundImageOpacity: 0.8,
				weWorkshopDir: "",
				weWallpaperId: "",
				themeFollowWallpaper: true,
				themeFollowWallpaperMode: "dynamic",
				themeFollowWallpaperAutoScheme: false,
				language: "zh-CN",
				fontSize: "md",
				fontFamilyBase: "system",
				fontFamilyBaseCustom: "",
				fontFamilyMono: "system",
				fontFamilyMonoCustom: "",
			},
			systemLanguage: null,
			settingsLoaded: true,
		});
		for (const key of Object.keys(tokens)) {
			if (!key.startsWith("--color-bg-")) continue;
			const value = root.style.getPropertyValue(key);
			if (key === "--color-bg-popover") {
				assert.match(value, /^color-mix\(in srgb, .+ (9[2-9]|100)%, transparent\)$/, `${key} (dark=${isDark}) expected >=92% mix, got ${value}`);
			} else {
				assert.match(value, /^color-mix\(in srgb, .+ 30%, transparent\)$/, `${key} (dark=${isDark}) expected 30% translucent mix, got ${value}`);
			}
		}
	}
});

test("muted dark wallpapers stay deep and low-haze instead of lifting into warm-gray veil", () => {
	const tokens = buildWallpaperDynamicTokens(argbFromHex("#3c404b"), true);
	const bgApp = Hct.fromInt(argbFromHex(tokens["--color-bg-app"]));
	const textSecondary = Hct.fromInt(argbFromHex(tokens["--color-text-secondary"]));
	// bgApp tone stays close to classic dark #121212 (~5.5), avoiding lifted gray haze over video
	assert.ok(bgApp.tone <= 6.5, `expected deep bgApp tone <= 6.5, got ${bgApp.tone}`);
	// Low-chroma wallpaper text should stay crisp and nearly neutral, not strongly yellow/beige
	assert.ok(textSecondary.chroma <= 4, `expected muted textSecondary chroma <= 4, got ${textSecondary.chroma}`);
});
