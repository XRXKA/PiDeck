import type { AppSettings } from "../../../../../shared/types";
import { createDefaultFileOpenToolByType, FILE_OPEN_TYPE_CATEGORIES, type FileOpenTool, type FileOpenTypeCategory } from "../../../../../shared/fileOpenTool";
import { t, type TranslationKey } from "../../../i18n";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../ui-shadcn/select";
import { DirtyMarker, SettingRow } from "./SettingRows";

const CATEGORY_LABEL_KEYS: Record<FileOpenTypeCategory, TranslationKey> = {
	markdown: "settings.fileOpenTool.type.markdown",
	pdf: "settings.fileOpenTool.type.pdf",
	office: "settings.fileOpenTool.type.office",
	image: "settings.fileOpenTool.type.image",
	code: "settings.fileOpenTool.type.code",
	other: "settings.fileOpenTool.type.other",
};

type FileOpenToolSectionProps = {
	draft: AppSettings;
	updateDraft: (patch: Partial<AppSettings>) => void;
	isDirty: (field: keyof AppSettings) => boolean;
};

/**
 * 按文件类型选择打开方式（内置应用 / 系统应用）。
 * 独立子组件，保持 CommonTab 行数在门禁上限内。
 */
export function FileOpenToolSection(props: FileOpenToolSectionProps) {
	const { draft, updateDraft, isDirty } = props;
	const byType = draft.fileOpenToolByType ?? createDefaultFileOpenToolByType();
	const options: { value: FileOpenTool; label: string }[] = [
		{ value: "builtin", label: t("settings.fileOpenTool.builtin") },
		{ value: "system", label: t("settings.fileOpenTool.system") },
	];
	const fileTabOpenModeOptions = [
		{ value: "permanent", label: t("settings.fileTabOpenMode.permanent") },
		{ value: "preview", label: t("settings.fileTabOpenMode.preview") },
	];
	const docxOpenModeOptions = [
		{ value: "readonly", label: t("settings.docxOpenMode.readonly") },
		{ value: "edit", label: t("settings.docxOpenMode.edit") },
	];

	return (
		<>
			<SettingRow
				anchor="common-file-tab-open-mode"
				title={
					<>
						<span>{t("settings.fileTabOpenMode")}</span>
						<DirtyMarker dirty={isDirty("fileTabOpenMode")} label={t("settings.fileTabOpenMode")} />
					</>
				}
				description={t("settings.fileTabOpenModeDesc")}
				alignEnd={false}
			>
				<Select value={draft.fileTabOpenMode ?? "permanent"} onValueChange={(value) => updateDraft({ fileTabOpenMode: value as AppSettings["fileTabOpenMode"] })}>
					<SelectTrigger className="w-full">
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						{fileTabOpenModeOptions.map((option) => (
							<SelectItem key={option.value} value={option.value}>
								{option.label}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
			</SettingRow>
			<SettingRow
				anchor="common-docx-open-mode"
				title={
					<>
						<span>{t("settings.docxOpenMode")}</span>
						<DirtyMarker dirty={isDirty("docxOpenMode")} label={t("settings.docxOpenMode")} />
					</>
				}
				description={t("settings.docxOpenModeDesc")}
				alignEnd={false}
			>
				<Select value={draft.docxOpenMode ?? "readonly"} onValueChange={(value) => updateDraft({ docxOpenMode: value as AppSettings["docxOpenMode"] })}>
					<SelectTrigger className="w-full">
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						{docxOpenModeOptions.map((option) => (
							<SelectItem key={option.value} value={option.value}>
								{option.label}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
			</SettingRow>
			<SettingRow
				anchor="common-file-open-tool"
				title={
					<>
						<span>{t("settings.fileOpenTool")}</span>
						<DirtyMarker dirty={isDirty("fileOpenToolByType")} label={t("settings.fileOpenTool")} />
					</>
				}
				description={t("settings.fileOpenToolDesc")}
				alignEnd={false}
			>
				<div className="flex w-full flex-col gap-2">
					{FILE_OPEN_TYPE_CATEGORIES.map((category) => (
						<div key={category} className="flex items-center justify-between gap-3">
							<span className="text-caption text-text-secondary">{t(CATEGORY_LABEL_KEYS[category])}</span>
							<Select
								value={byType[category] ?? draft.fileOpenTool ?? "builtin"}
								onValueChange={(value) =>
									updateDraft({
										fileOpenToolByType: {
											...byType,
											[category]: value as FileOpenTool,
										},
									})
								}
							>
								<SelectTrigger className="w-40">
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									{options.map((option) => (
										<SelectItem key={option.value} value={option.value}>
											{option.label}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</div>
					))}
				</div>
			</SettingRow>
		</>
	);
}
