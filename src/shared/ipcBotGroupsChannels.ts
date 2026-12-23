/** 会话分组、项目内会话目录与多智能体群聊 IPC 通道（自 `src/shared/ipc.ts` 拆出，由其 spread 汇聚）。 */
export const sessionGroupsChannels = {
	sessionGroupsList: "session-groups:list",
	sessionGroupsSave: "session-groups:save",
	sessionGroupsDelete: "session-groups:delete",
	sessionGroupsReorder: "session-groups:reorder",
	sessionGroupsChanged: "session-groups:changed",
	sessionFoldersList: "session-folders:list",
	sessionFoldersCreate: "session-folders:create",
	sessionFoldersRename: "session-folders:rename",
	sessionFoldersDelete: "session-folders:delete",
	sessionFoldersMoveSession: "session-folders:move-session",
	sessionFoldersChanged: "session-folders:changed",
} as const;

export const botGroupsChannels = {
	botGroupsGetSnapshot: "bot-groups:get-snapshot",
	botGroupsSaveGroup: "bot-groups:save-group",
	botGroupsDeleteGroup: "bot-groups:delete-group",
	botGroupsSavePlan: "bot-groups:save-plan",
	botGroupsDeletePlan: "bot-groups:delete-plan",
	botGroupsMigrate: "bot-groups:migrate",
	botGroupsChanged: "bot-groups:changed",
} as const;
