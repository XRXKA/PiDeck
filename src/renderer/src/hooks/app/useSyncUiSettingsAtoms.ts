import { useSetAtom } from "jotai";
import { useEffect } from "react";
import type { AppSettings } from "../../../../shared/types";
import { composerHistoryArrowUpAtom, defaultAgentBackendAtom, docxOpenModeAtom, fileOpenToolAtom, fileOpenToolByTypeAtom, fileTabOpenModeAtom, gitDiffOpenToolAtom } from "../../atoms/app-ui-atoms";

/** 将 AppSettings 中的高频 UI 行为项同步到 Jotai atom 快照，供深层子组件按需读取。 */
export function useSyncUiSettingsAtoms(settings: AppSettings): void {
	const setDefaultAgentBackend = useSetAtom(defaultAgentBackendAtom);
	const setGitDiffOpenTool = useSetAtom(gitDiffOpenToolAtom);
	const setFileOpenTool = useSetAtom(fileOpenToolAtom);
	const setFileOpenToolByType = useSetAtom(fileOpenToolByTypeAtom);
	const setFileTabOpenMode = useSetAtom(fileTabOpenModeAtom);
	const setDocxOpenMode = useSetAtom(docxOpenModeAtom);
	const setComposerHistoryArrowUp = useSetAtom(composerHistoryArrowUpAtom);
	useEffect(() => {
		setDefaultAgentBackend(settings.defaultAgentBackend);
		setGitDiffOpenTool(settings.gitDiffOpenTool ?? "builtin");
		setFileOpenTool(settings.fileOpenTool ?? "builtin");
		if (settings.fileOpenToolByType) setFileOpenToolByType(settings.fileOpenToolByType);
		setFileTabOpenMode(settings.fileTabOpenMode ?? "permanent");
		setDocxOpenMode(settings.docxOpenMode ?? "readonly");
		setComposerHistoryArrowUp(settings.composerHistoryArrowUp ?? true);
	}, [settings, setDefaultAgentBackend, setGitDiffOpenTool, setFileOpenTool, setFileOpenToolByType, setFileTabOpenMode, setDocxOpenMode, setComposerHistoryArrowUp]);
}
