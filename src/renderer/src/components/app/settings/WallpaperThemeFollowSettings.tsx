import type { AppSettings } from "../../../../../shared/types";
import { t } from "../../../i18n";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../ui-shadcn/select";
import { DirtyMarker, SettingRow, SettingSwitchRow } from "./SettingRows";

/** 壁纸动态取色主题设置组：总开关 + 视频取色模式 + 自动切换明暗子开关。 */
export function WallpaperThemeFollowSettings(props: { draft: AppSettings; updateDraft: (patch: Partial<AppSettings>) => void; isDirty: (field: keyof AppSettings) => boolean }) {
	const { draft, updateDraft, isDirty } = props;
	return (
		<>
			<SettingSwitchRow
				anchor="appearance-theme-follow-wallpaper"
				title={
					<>
						<span>{t("settings.themeFollowWallpaper")}</span>
						<DirtyMarker dirty={isDirty("themeFollowWallpaper")} label={t("settings.themeFollowWallpaper")} />
					</>
				}
				description={t("settings.themeFollowWallpaperDesc")}
				checked={Boolean(draft.themeFollowWallpaper)}
				onChange={(checked) => updateDraft({ themeFollowWallpaper: checked })}
			/>
			{draft.themeFollowWallpaper ? (
				<>
					<SettingRow
						title={
							<>
								<span>{t("settings.themeFollowWallpaperMode")}</span>
								<DirtyMarker dirty={isDirty("themeFollowWallpaperMode")} label={t("settings.themeFollowWallpaperMode")} />
							</>
						}
						description={t("settings.themeFollowWallpaperModeDesc")}
					>
						<Select value={draft.themeFollowWallpaperMode ?? "dynamic"} onValueChange={(value) => updateDraft({ themeFollowWallpaperMode: value as AppSettings["themeFollowWallpaperMode"] })}>
							<SelectTrigger className="w-44">
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="dynamic">{t("settings.themeFollowWallpaperModeDynamic")}</SelectItem>
								<SelectItem value="static">{t("settings.themeFollowWallpaperModeStatic")}</SelectItem>
							</SelectContent>
						</Select>
					</SettingRow>
					<SettingSwitchRow
						title={
							<>
								<span>{t("settings.themeFollowWallpaperAutoScheme")}</span>
								<DirtyMarker dirty={isDirty("themeFollowWallpaperAutoScheme")} label={t("settings.themeFollowWallpaperAutoScheme")} />
							</>
						}
						description={t("settings.themeFollowWallpaperAutoSchemeDesc")}
						checked={Boolean(draft.themeFollowWallpaperAutoScheme)}
						onChange={(checked) => updateDraft({ themeFollowWallpaperAutoScheme: checked })}
					/>
				</>
			) : null}
		</>
	);
}
