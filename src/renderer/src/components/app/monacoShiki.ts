import { shikiToMonaco, textmateThemeToMonacoTheme } from "@shikijs/monaco";
import type * as monacoNs from "monaco-editor";
import { bundledLanguages, getSingletonHighlighter } from "../../shiki/bundle";

type ShikiHighlighter = Awaited<ReturnType<typeof getSingletonHighlighter>>;
let highlighterPromise: Promise<ShikiHighlighter> | null = null;
const registeredLanguages = new Set<string>();
let themesRegistered = false;

function getMonacoShikiHighlighter(): Promise<ShikiHighlighter> {
	if (!highlighterPromise) {
		highlighterPromise = getSingletonHighlighter({
			themes: ["dark-plus", "light-plus"],
			langs: [],
		});
	}
	return highlighterPromise;
}

export function isMonacoShikiReady(): boolean {
	return themesRegistered;
}

/**
 * 为 Monaco 注入 VS Code 原生 `dark-plus` / `light-plus` 主题与 Shiki TextMate 语法。
 * 成功加载后返回 true，调用方可将主题切换为 `"dark-plus"` / `"light-plus"`。
 */
export async function ensureMonacoShikiSupport(monaco: typeof monacoNs, languageId: string): Promise<boolean> {
	try {
		const highlighter = await getMonacoShikiHighlighter();
		// 若其他模块（如 Markdown/Diff）先创建了单例，需显式补载 dark-plus / light-plus
		const loadedThemes = highlighter.getLoadedThemes();
		for (const themeName of ["dark-plus", "light-plus"] as const) {
			if (!loadedThemes.includes(themeName)) {
				await highlighter.loadTheme(themeName);
			}
		}

		const targetLang = languageId in bundledLanguages ? languageId : undefined;
		let needsRegister = !themesRegistered;

		if (targetLang && !registeredLanguages.has(targetLang)) {
			const loaded = highlighter.getLoadedLanguages();
			if (!loaded.includes(targetLang)) {
				await highlighter.loadLanguage(targetLang as never);
			}
			if (!monaco.languages.getLanguages().some((item) => item.id === targetLang)) {
				monaco.languages.register({ id: targetLang });
			}
			registeredLanguages.add(targetLang);
			needsRegister = true;
		}

		if (needsRegister) {
			shikiToMonaco(highlighter, monaco as unknown as Parameters<typeof shikiToMonaco>[1]);
			// 为防新挂载实例在状态同步前使用 vs / vs-dark，同步注册别名主题避免 Shiki 报 Theme not found
			monaco.editor.defineTheme("vs-dark", textmateThemeToMonacoTheme(highlighter.getTheme("dark-plus")) as unknown as monacoNs.editor.IStandaloneThemeData);
			monaco.editor.defineTheme("vs", textmateThemeToMonacoTheme(highlighter.getTheme("light-plus")) as unknown as monacoNs.editor.IStandaloneThemeData);
			themesRegistered = true;
		}
		return themesRegistered;
	} catch {
		return false;
	}
}
