import { StateEffect, type EditorState, type Extension } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";

export interface CodeMirrorVimLabels {
	mode?: string;
}

export const codeMirrorVimModeChangedEffect = StateEffect.define<boolean>();

export function codeMirrorVimNormalModeActive(_target: EditorState | EditorView): boolean {
	return false;
}

export function isCodeMirrorVimNormalMode(_state: EditorState): boolean {
	return false;
}

export function isCodeMirrorVimVisualMode(_state: EditorState): boolean {
	return false;
}

export function reconfigureCodeMirrorVimMode(_view: EditorView, _enabled: boolean): Extension | void {
	return [];
}
