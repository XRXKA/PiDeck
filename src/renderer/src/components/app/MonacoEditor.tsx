import * as monaco from "monaco-editor";
import editorWorker from "monaco-editor/editor/editor.worker?worker";
import cssWorker from "monaco-editor/language/css/css.worker?worker";
import htmlWorker from "monaco-editor/language/html/html.worker?worker";
import jsonWorker from "monaco-editor/language/json/json.worker?worker";
import tsWorker from "monaco-editor/language/typescript/ts.worker?worker";
import { memo, useEffect, useRef, useState } from "react";
import { t } from "../../i18n";
import { registerEditorFindHandler } from "../../utils/editorFindBridge";
import { registerEditorHighlightHandlers } from "../../utils/editorHighlightBridge";
import { isEditorFindShortcut } from "../../utils/editorFindShortcut";
import { isEditableTarget } from "../../utils/fileSearchTrigger";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../ui-shadcn/dropdown-menu";
import { ensureMonacoShikiSupport, isMonacoShikiReady } from "./monacoShiki";
import { MONACO_FIND_OPTIONS } from "./monaco/monacoFindOptions";
import { restoreCodeEditorViewState, saveCodeEditorViewState } from "./monaco/monacoViewStateCache";
import { stepViewerZoom } from "./preview/fileViewerZoom";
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

export type MonacoEditorProps = {
	value: string;
	onChange?: (value: string) => void;
	language?: string;
	height?: string;
	lineSeparator?: "\n" | "\r\n";
	readOnly?: boolean;
	onAttachSelection?: (startLine: number, endLine: number) => void;
	initialLine?: number;
	wordWrap?: boolean;
	zoomPercent?: number;
	onZoomChange?: (nextZoom: number) => void;
	theme?: "light" | "dark";
	viewStateKey?: string;
};

type SelectionMenu = {
	x: number;
	y: number;
	startLine: number;
	endLine: number;
};

type HighlightEntry = {
	id: string;
	range: monaco.IRange;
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

function resolveMonacoLanguage(language?: string): string {
	if (!language) return "plaintext";
	const normalized = language.trim().toLowerCase().replace(/^\./, "");
	return LANGUAGE_ALIAS[normalized] ?? normalized;
}

const mountedEditors: monaco.editor.IStandaloneCodeEditor[] = [];
let activeEditor: monaco.editor.IStandaloneCodeEditor | null = null;
const highlightsByEditor = new WeakMap<monaco.editor.IStandaloneCodeEditor, { collection: monaco.editor.IEditorDecorationsCollection; entries: HighlightEntry[] }>();

function syncEditorHighlights(editor: monaco.editor.IStandaloneCodeEditor): number {
	const state = highlightsByEditor.get(editor);
	if (!state) return 0;
	state.collection.set(
		state.entries.map((entry) => ({
			range: entry.range,
			options: { inlineClassName: "cm-pideck-user-highlight" },
		})),
	);
	return state.entries.length;
}

function rangesOverlapOrContain(a: monaco.IRange, b: monaco.IRange): boolean {
	const bCollapsed = b.startLineNumber === b.endLineNumber && b.startColumn === b.endColumn;
	if (bCollapsed) {
		const afterStart = b.startLineNumber > a.startLineNumber || (b.startLineNumber === a.startLineNumber && b.startColumn >= a.startColumn);
		const beforeEnd = b.startLineNumber < a.endLineNumber || (b.startLineNumber === a.endLineNumber && b.startColumn <= a.endColumn);
		return afterStart && beforeEnd;
	}
	const endsBeforeStart = b.endLineNumber < a.startLineNumber || (b.endLineNumber === a.startLineNumber && b.endColumn <= a.startColumn);
	const startsAfterEnd = b.startLineNumber > a.endLineNumber || (b.startLineNumber === a.endLineNumber && b.startColumn >= a.endColumn);
	return !(endsBeforeStart || startsAfterEnd);
}

function isVisibleMonacoDom(dom: HTMLElement | null | undefined): dom is HTMLElement {
	return Boolean(dom && dom.isConnected && !dom.closest(".hidden"));
}

function openActiveMonacoFind(): boolean {
	const target = mountedEditors.find((ed) => ed === activeEditor && isVisibleMonacoDom(ed.getDomNode())) ?? mountedEditors.find((ed) => isVisibleMonacoDom(ed.getDomNode()));
	if (!target) return false;
	activeEditor = target;
	target.focus();
	void target.getAction("actions.find")?.run();
	return true;
}

function handleGlobalMonacoFindShortcut(event: KeyboardEvent) {
	if (!isEditorFindShortcut(event)) return;
	const target = event.target instanceof Element ? event.target : null;
	if (target?.closest(".monaco-editor")) return;
	if (isEditableTarget(target)) return;
	if (!openActiveMonacoFind()) return;
	event.preventDefault();
}

if (typeof window !== "undefined") window.addEventListener("keydown", handleGlobalMonacoFindShortcut);

registerEditorFindHandler(openActiveMonacoFind);
registerEditorHighlightHandlers(
	{
		toggleSelection: () => {
			const editor = mountedEditors.find((ed) => ed === activeEditor && isVisibleMonacoDom(ed.getDomNode())) ?? mountedEditors.find((ed) => isVisibleMonacoDom(ed.getDomNode()));
			if (!editor) return 0;
			const selection = editor.getSelection();
			const state = highlightsByEditor.get(editor);
			if (!selection || !state) return state?.entries.length ?? 0;

			const remaining = state.entries.filter((entry) => !rangesOverlapOrContain(entry.range, selection));
			if (remaining.length !== state.entries.length) {
				state.entries = remaining;
			} else if (!selection.isEmpty()) {
				state.entries = [
					...state.entries,
					{
						id: `${Date.now()}-${Math.random()}`,
						range: {
							startLineNumber: selection.startLineNumber,
							startColumn: selection.startColumn,
							endLineNumber: selection.endLineNumber,
							endColumn: selection.endColumn,
						},
					},
				];
			}
			return syncEditorHighlights(editor);
		},
		clearAll: () => {
			const editor = mountedEditors.find((ed) => ed === activeEditor && isVisibleMonacoDom(ed.getDomNode())) ?? mountedEditors.find((ed) => isVisibleMonacoDom(ed.getDomNode()));
			if (!editor) return 0;
			const state = highlightsByEditor.get(editor);
			if (!state) return 0;
			state.entries = [];
			return syncEditorHighlights(editor);
		},
	},
	() => mountedEditors.some((ed) => isVisibleMonacoDom(ed.getDomNode())),
);

/**
 * Code - OSS 核心编辑器（Monaco Editor）轻量封装：
 * - 使用 VS Code 原生主题（vs / vs-dark），不应用 PiDeck 自定义色板；
 * - 仅启用核心编辑、查找替换、折叠、换行、缩放与阅读高亮等基础能力。
 */
export const MonacoEditor = memo(function MonacoEditor({ value, onChange, language, height = "100%", lineSeparator, readOnly = false, onAttachSelection, initialLine, wordWrap = true, zoomPercent = 100, onZoomChange, theme = "dark", viewStateKey }: MonacoEditorProps) {
	const hostRef = useRef<HTMLDivElement | null>(null);
	const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
	const suppressOnChangeRef = useRef(false);
	const onChangeRef = useRef(onChange);
	onChangeRef.current = onChange;
	const onAttachSelectionRef = useRef(onAttachSelection);
	onAttachSelectionRef.current = onAttachSelection;
	const initialLineRef = useRef(initialLine);
	initialLineRef.current = initialLine;
	const themeRef = useRef(theme);
	themeRef.current = theme;
	const [shikiReady, setShikiReady] = useState(() => isMonacoShikiReady());
	const zoomPercentRef = useRef(zoomPercent);
	zoomPercentRef.current = zoomPercent;
	const onZoomChangeRef = useRef(onZoomChange);
	onZoomChangeRef.current = onZoomChange;
	const [selectionMenu, setSelectionMenu] = useState<SelectionMenu | null>(null);

	useEffect(() => {
		if (!hostRef.current) return;
		const resolvedLang = resolveMonacoLanguage(language);
		const monacoTheme = shikiReady ? (theme === "light" ? "light-plus" : "dark-plus") : theme === "light" ? "vs" : "vs-dark";
		const model = monaco.editor.createModel(value, resolvedLang);
		model.setEOL(lineSeparator === "\r\n" ? monaco.editor.EndOfLineSequence.CRLF : monaco.editor.EndOfLineSequence.LF);

		let disposed = false;
		void ensureMonacoShikiSupport(monaco, resolvedLang).then((ready) => {
			if (disposed || !ready) return;
			setShikiReady(true);
			monaco.editor.setTheme(themeRef.current === "light" ? "light-plus" : "dark-plus");
			if (model.getLanguageId() !== resolvedLang) {
				monaco.editor.setModelLanguage(model, resolvedLang);
			}
		});

		const editor = monaco.editor.create(hostRef.current, {
			model,
			theme: monacoTheme,
			readOnly,
			automaticLayout: true,
			fixedOverflowWidgets: true,
			find: MONACO_FIND_OPTIONS,
			wordWrap: wordWrap ? "on" : "off",
			fontSize: Math.round((13 * zoomPercent) / 100),
			mouseWheelZoom: false,
			lineNumbers: "on",
			folding: true,
			minimap: { enabled: false },
			scrollBeyondLastLine: false,
			bracketPairColorization: { enabled: true },
			tabSize: 2,
			insertSpaces: true,
			renderWhitespace: "selection",
			contextmenu: true,
		});

		editorRef.current = editor;
		highlightsByEditor.set(editor, { collection: editor.createDecorationsCollection([]), entries: [] });
		mountedEditors.push(editor);
		activeEditor = editor;

		const focusSub = editor.onDidFocusEditorWidget(() => {
			activeEditor = editor;
		});
		const hostEl = hostRef.current;
		const onWheel = (event: WheelEvent) => {
			if (!(event.ctrlKey || event.metaKey) || !onZoomChangeRef.current) return;
			event.preventDefault();
			event.stopPropagation();
			onZoomChangeRef.current(stepViewerZoom(zoomPercentRef.current, event.deltaY < 0 ? 1 : -1));
		};
		hostEl.addEventListener("wheel", onWheel, { passive: false, capture: true });
		const changeSub = editor.onDidChangeModelContent(() => {
			if (suppressOnChangeRef.current) return;
			onChangeRef.current?.(model.getValue());
		});
		const contextSub = editor.onContextMenu((event) => {
			const sel = editor.getSelection();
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

		const targetLine = initialLineRef.current;
		if (targetLine !== undefined && model.getLineCount() > 0) {
			const clamped = Math.min(Math.max(1, targetLine), model.getLineCount());
			editor.setPosition({ lineNumber: clamped, column: 1 });
			editor.revealLineInCenter(clamped);
		} else {
			restoreCodeEditorViewState(viewStateKey, editor);
		}

		return () => {
			disposed = true;
			saveCodeEditorViewState(viewStateKey, editor);
			hostEl.removeEventListener("wheel", onWheel, { capture: true });
			focusSub.dispose();
			changeSub.dispose();
			contextSub.dispose();
			const idx = mountedEditors.indexOf(editor);
			if (idx >= 0) mountedEditors.splice(idx, 1);
			if (activeEditor === editor) activeEditor = mountedEditors.at(-1) ?? null;
			highlightsByEditor.delete(editor);
			editor.dispose();
			model.dispose();
			editorRef.current = null;
		};
	}, [language, readOnly, lineSeparator]);

	useEffect(() => {
		if (!shikiReady && !isMonacoShikiReady()) return;
		try {
			monaco.editor.setTheme(theme === "light" ? "light-plus" : "dark-plus");
		} catch {
			// ignore transient theme lookup before shiki finishes registering
		}
	}, [theme, shikiReady]);

	useEffect(() => {
		editorRef.current?.updateOptions({
			wordWrap: wordWrap ? "on" : "off",
			fontSize: Math.round((13 * zoomPercent) / 100),
		});
	}, [wordWrap, zoomPercent]);

	useEffect(() => {
		const editor = editorRef.current;
		const model = editor?.getModel();
		if (!editor || !model || initialLine === undefined) return;
		const clamped = Math.min(Math.max(1, initialLine), model.getLineCount());
		editor.setPosition({ lineNumber: clamped, column: 1 });
		editor.revealLineInCenter(clamped);
	}, [initialLine]);

	useEffect(() => {
		const editor = editorRef.current;
		const model = editor?.getModel();
		if (!editor || !model || model.getValue() === value) return;
		suppressOnChangeRef.current = true;
		try {
			model.setValue(value);
		} finally {
			suppressOnChangeRef.current = false;
		}
		const targetLine = initialLineRef.current;
		if (targetLine !== undefined && model.getLineCount() > 0) {
			const clamped = Math.min(Math.max(1, targetLine), model.getLineCount());
			editor.setPosition({ lineNumber: clamped, column: 1 });
			editor.revealLineInCenter(clamped);
		}
	}, [value]);

	return (
		<div ref={hostRef} style={{ height, width: "100%", minHeight: 60 }} className="pideck-monaco-host relative overflow-hidden">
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
