import type { editor } from "monaco-editor";

const MAX_VIEW_STATE_ENTRIES = 64;

const codeViewStateCache = new Map<string, editor.ICodeEditorViewState>();
const diffViewStateCache = new Map<string, editor.IDiffEditorViewState>();

function setLru<T>(cache: Map<string, T>, key: string, value: T): void {
	if (cache.has(key)) cache.delete(key);
	cache.set(key, value);
	while (cache.size > MAX_VIEW_STATE_ENTRIES) {
		const oldest = cache.keys().next().value;
		if (oldest === undefined) break;
		cache.delete(oldest);
	}
}

export function saveCodeEditorViewState(key: string | undefined, ed: editor.IStandaloneCodeEditor | null): void {
	if (!key || !ed) return;
	const state = ed.saveViewState();
	if (state) setLru(codeViewStateCache, key, state);
}

export function restoreCodeEditorViewState(key: string | undefined, ed: editor.IStandaloneCodeEditor | null): boolean {
	if (!key || !ed) return false;
	const state = codeViewStateCache.get(key);
	if (!state) return false;
	setLru(codeViewStateCache, key, state);
	ed.restoreViewState(state);
	return true;
}

export function saveDiffEditorViewState(key: string | undefined, ed: editor.IStandaloneDiffEditor | null): void {
	if (!key || !ed) return;
	const state = ed.saveViewState();
	if (state) setLru(diffViewStateCache, key, state);
}

export function restoreDiffEditorViewState(key: string | undefined, ed: editor.IStandaloneDiffEditor | null): boolean {
	if (!key || !ed) return false;
	const state = diffViewStateCache.get(key);
	if (!state) return false;
	setLru(diffViewStateCache, key, state);
	ed.restoreViewState(state);
	return true;
}

export function __clearMonacoViewStateCachesForTest(): void {
	codeViewStateCache.clear();
	diffViewStateCache.clear();
}
