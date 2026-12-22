import * as monaco from "monaco-editor";
import editorWorker from "monaco-editor/editor/editor.worker?worker";
import cssWorker from "monaco-editor/language/css/css.worker?worker";
import htmlWorker from "monaco-editor/language/html/html.worker?worker";
import jsonWorker from "monaco-editor/language/json/json.worker?worker";
import tsWorker from "monaco-editor/language/typescript/ts.worker?worker";
import { memo, useEffect, useRef, useState } from "react";
import { t } from "../../i18n";
import { registerEditorFindHandler } from "../../utils/editorFindBridge";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../ui-shadcn/dropdown-menu";
import { ensureMonacoShikiSupport, isMonacoShikiReady } from "./monacoShiki";
import { MONACO_FIND_OPTIONS } from "./monaco/monacoFindOptions";
import { restoreDiffEditorViewState, saveDiffEditorViewState } from "./monaco/monacoViewStateCache";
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
	onAttachSelection?: (startLine: number, endLine: number) => void;
	viewStateKey?: string;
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
export const MonacoDiffEditor = memo(function MonacoDiffEditor({ original, modified, filePath, viewMode, theme = "dark", wordWrap = false, lineSeparator, readOnly = false, onChange, onAttachSelection, viewStateKey }: MonacoDiffEditorProps) {
	const hostRef = useRef<HTMLDivElement | null>(null);
	const diffEditorRef = useRef<monaco.editor.IStandaloneDiffEditor | null>(null);
	const originalModelRef = useRef<monaco.editor.ITextModel | null>(null);
	const modifiedModelRef = useRef<monaco.editor.ITextModel | null>(null);
	const suppressOnChangeRef = useRef(false);
	const onChangeRef = useRef(onChange);
	onChangeRef.current = onChange;
	const onAttachSelectionRef = useRef(onAttachSelection);
	onAttachSelectionRef.current = onAttachSelection;
	const themeRef = useRef(theme);
	themeRef.current = theme;
	const [shikiReady, setShikiReady] = useState(() => isMonacoShikiReady());
	const [selectionMenu, setSelectionMenu] = useState<{ x: number; y: number; startLine: number; endLine: number } | null>(null);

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
			find: MONACO_FIND_OPTIONS,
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

		const modifiedEditor = diffEditor.getModifiedEditor();
		const contextSub = modifiedEditor.onContextMenu((event) => {
			const sel = modifiedEditor.getSelection();
			if (!sel || sel.isEmpty() || !onAttachSelectionRef.current) return;
			event.event.preventDefault();
			event.event.stopPropagation();
			setSelectionMenu({
				x: event.event.posx,
				y: event.event.posy,
				startLine: sel.startLineNumber,
				endLine: sel.endLineNumber,
			});
		});

		const resolvedViewStateKey = viewStateKey ?? `diff:${filePath}`;
		restoreDiffEditorViewState(resolvedViewStateKey, diffEditor);

		const unregisterFind = registerEditorFindHandler(() => {
			if (!host.isConnected || host.closest(".hidden")) return false;
			modifiedEditor.focus();
			void modifiedEditor.getAction("actions.find")?.run();
			return true;
		});

		return () => {
			disposed = true;
			saveDiffEditorViewState(resolvedViewStateKey, diffEditor);
			unregisterFind();
			contextSub.dispose();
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

	return (
		<div ref={hostRef} className="pideck-monaco-host relative h-full w-full overflow-hidden">
			{selectionMenu && (
				<DropdownMenu
					open
					onOpenChange={(open) => {
						if (!open) setSelectionMenu(null);
					}}
				>
					<DropdownMenuTrigger
						aria-hidden
						tabIndex={-1}
						style={{
							position: "fixed",
							left: selectionMenu.x,
							top: selectionMenu.y,
							width: 0,
							height: 0,
							padding: 0,
							border: 0,
							background: "transparent",
							pointerEvents: "none",
						}}
					/>
					<DropdownMenuContent align="start" side="bottom" className="min-w-44">
						<DropdownMenuItem
							onSelect={() => {
								const menu = selectionMenu;
								setSelectionMenu(null);
								onAttachSelectionRef.current?.(menu.startLine, menu.endLine);
							}}
						>
							{t("editor.attachSelectionRange", {
								range: selectionMenu.startLine === selectionMenu.endLine ? String(selectionMenu.startLine) : `${selectionMenu.startLine}-${selectionMenu.endLine}`,
							})}
						</DropdownMenuItem>
					</DropdownMenuContent>
				</DropdownMenu>
			)}
		</div>
	);
});
