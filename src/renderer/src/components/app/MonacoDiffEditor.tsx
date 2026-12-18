import * as monaco from "monaco-editor";
import editorWorker from "monaco-editor/editor/editor.worker?worker";
import cssWorker from "monaco-editor/language/css/css.worker?worker";
import htmlWorker from "monaco-editor/language/html/html.worker?worker";
import jsonWorker from "monaco-editor/language/json/json.worker?worker";
import tsWorker from "monaco-editor/language/typescript/ts.worker?worker";
import { memo, useEffect, useRef, useState } from "react";
import { registerEditorFindHandler } from "../../utils/editorFindBridge";
import { ensureMonacoShikiSupport, isMonacoShikiReady } from "./monacoShiki";
import "../../styles/monaco-pideck.css";

type GlobalWithMonacoEnv = typeof globalThis & {
	MonacoEnvironment?: {
		getWorker: (_moduleId: string, label: string) => Worker;
	};
};

if (typeof globalThis !== "undefined" && !(globalThis as GlobalWithMonacoEnv).MonacoEnvironment) {
	(globalThis as GlobalWithMonacoEnv).MonacoEnvironment = {
		getWorker(_moduleId: string, label: string) {
			if (label === "json") return new jsonWorker();
			if (label === "css" || label === "scss" || label === "less") return new cssWorker();
			if (label === "html" || label === "handlebars" || label === "razor") return new htmlWorker();
			if (label === "typescript" || label === "javascript") return new tsWorker();
			return new editorWorker();
		},
	};
}

export type MonacoDiffEditorProps = {
	original: string;
	modified: string;
	filePath: string;
	viewMode: "split" | "unified";
	theme?: "light" | "dark";
	wordWrap?: boolean;
	lineSeparator?: "\n" | "\r\n";
	readOnly?: boolean;
	onChange?: (value: string) => void;
};

const LANGUAGE_ALIAS: Record<string, string> = {
	ts: "typescript",
	tsx: "typescript",
	mts: "typescript",
	cts: "typescript",
	js: "javascript",
	jsx: "javascript",
	mjs: "javascript",
	cjs: "javascript",
	py: "python",
	md: "markdown",
	mdx: "markdown",
	yml: "yaml",
	sh: "shell",
	bash: "shell",
	zsh: "shell",
	rs: "rust",
	ps1: "powershell",
	psm1: "powershell",
	htm: "html",
	svg: "xml",
	cc: "cpp",
	cxx: "cpp",
	h: "cpp",
	hpp: "cpp",
	cs: "csharp",
	rb: "ruby",
	kt: "kotlin",
	txt: "plaintext",
	log: "plaintext",
};

function resolveDiffLanguage(filePath: string): string {
	const fileName = filePath.split(/[/\\]/).pop() ?? filePath;
	const ext = fileName.includes(".") ? (fileName.split(".").pop()?.toLowerCase() ?? "") : "";
	if (!ext) return "plaintext";
	return LANGUAGE_ALIAS[ext] ?? ext;
}

/**
 * 可编辑 Diff 视图（Monaco DiffEditor）：
 * - 左侧（原始内容 / Git HEAD）始终只读；
 * - 右侧（工作区未提交文件）支持直接编辑、撤销/重做、Ctrl+F 查找与自动保存；
 * - 主题与 MonacoEditor 共用 VS Code dark-plus / light-plus（经 Shiki 注入）。
 */
export const MonacoDiffEditor = memo(function MonacoDiffEditor({ original, modified, filePath, viewMode, theme = "dark", wordWrap = false, lineSeparator, readOnly = false, onChange }: MonacoDiffEditorProps) {
	const hostRef = useRef<HTMLDivElement | null>(null);
	const diffEditorRef = useRef<monaco.editor.IStandaloneDiffEditor | null>(null);
	const originalModelRef = useRef<monaco.editor.ITextModel | null>(null);
	const modifiedModelRef = useRef<monaco.editor.ITextModel | null>(null);
	const suppressOnChangeRef = useRef(false);
	const onChangeRef = useRef(onChange);
	onChangeRef.current = onChange;
	const themeRef = useRef(theme);
	themeRef.current = theme;
	const [shikiReady, setShikiReady] = useState(() => isMonacoShikiReady());

	useEffect(() => {
		const host = hostRef.current;
		if (!host) return;

		const resolvedLang = resolveDiffLanguage(filePath);
		const monacoTheme = shikiReady ? (theme === "light" ? "light-plus" : "dark-plus") : theme === "light" ? "vs" : "vs-dark";
		const eol = lineSeparator === "\r\n" ? monaco.editor.EndOfLineSequence.CRLF : monaco.editor.EndOfLineSequence.LF;

		const originalModel = monaco.editor.createModel(original, resolvedLang);
		const modifiedModel = monaco.editor.createModel(modified, resolvedLang);
		originalModel.setEOL(eol);
		modifiedModel.setEOL(eol);
		modifiedModel.updateOptions({ tabSize: 2, insertSpaces: true });
		originalModelRef.current = originalModel;
		modifiedModelRef.current = modifiedModel;

		let disposed = false;
		void ensureMonacoShikiSupport(monaco, resolvedLang).then((ready) => {
			if (disposed || !ready) return;
			setShikiReady(true);
			monaco.editor.setTheme(themeRef.current === "light" ? "light-plus" : "dark-plus");
			if (originalModel.getLanguageId() !== resolvedLang) {
				monaco.editor.setModelLanguage(originalModel, resolvedLang);
			}
			if (modifiedModel.getLanguageId() !== resolvedLang) {
				monaco.editor.setModelLanguage(modifiedModel, resolvedLang);
			}
		});

		const diffEditor = monaco.editor.createDiffEditor(host, {
			theme: monacoTheme,
			readOnly,
			originalEditable: false,
			renderSideBySide: viewMode === "split",
			automaticLayout: true,
			fixedOverflowWidgets: true,
			wordWrap: wordWrap ? "on" : "off",
			fontSize: 13,
			minimap: { enabled: false },
			scrollBeyondLastLine: false,
			renderOverviewRuler: true,
			ignoreTrimWhitespace: false,
			bracketPairColorization: { enabled: true },
		});
		diffEditor.setModel({ original: originalModel, modified: modifiedModel });
		diffEditorRef.current = diffEditor;

		const changeSub = modifiedModel.onDidChangeContent(() => {
			if (suppressOnChangeRef.current) return;
			onChangeRef.current?.(modifiedModel.getValue());
		});

		const unregisterFind = registerEditorFindHandler(() => {
			if (!host.isConnected || host.closest(".hidden")) return false;
			const modifiedEditor = diffEditor.getModifiedEditor();
			modifiedEditor.focus();
			void modifiedEditor.getAction("actions.find")?.run();
			return true;
		});

		return () => {
			disposed = true;
			unregisterFind();
			changeSub.dispose();
			diffEditor.setModel(null);
			diffEditor.dispose();
			originalModel.dispose();
			modifiedModel.dispose();
			diffEditorRef.current = null;
			originalModelRef.current = null;
			modifiedModelRef.current = null;
		};
		// 仅在切换文件时重建 DiffEditor；布局/换行/主题/只读走下方 updateOptions
	}, [filePath]);

	useEffect(() => {
		const model = originalModelRef.current;
		if (!model || model.getValue() === original) return;
		model.setValue(original);
	}, [original]);

	useEffect(() => {
		const model = modifiedModelRef.current;
		if (!model || model.getValue() === modified) return;
		suppressOnChangeRef.current = true;
		try {
			model.setValue(modified);
		} finally {
			suppressOnChangeRef.current = false;
		}
	}, [modified]);

	useEffect(() => {
		diffEditorRef.current?.updateOptions({
			renderSideBySide: viewMode === "split",
			wordWrap: wordWrap ? "on" : "off",
			readOnly,
		});
	}, [viewMode, wordWrap, readOnly]);

	useEffect(() => {
		const nextTheme = shikiReady ? (theme === "light" ? "light-plus" : "dark-plus") : theme === "light" ? "vs" : "vs-dark";
		monaco.editor.setTheme(nextTheme);
	}, [theme, shikiReady]);

	return <div ref={hostRef} className="h-full w-full overflow-hidden" />;
});
