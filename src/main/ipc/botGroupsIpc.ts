/**
 * 多智能体群聊与计划 IPC：边界校验与日志，业务在 BotGroupStore。
 */
import { ipcMain } from "electron";
import { ipcChannels } from "../../shared/ipc";
import type { BotGroupsMigrateInput, BotGroupsSnapshot } from "../../shared/types/botGroups";
import type { BotGroupStore } from "../botGroups/BotGroupStore";
import type { AppLogger } from "../logging/AppLogger";

export type BotGroupsIpcDeps = {
	store: BotGroupStore;
	appLogger: AppLogger;
};

function parseGroupId(value: unknown): string {
	const id = typeof value === "string" ? value.trim() : "";
	if (!id || id.length > 200) throw new Error("invalid-bot-group-id");
	return id;
}

function parseMigrateInput(value: unknown): BotGroupsMigrateInput {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return { groups: [], plans: {} };
	const raw = value as Record<string, unknown>;
	return {
		groups: Array.isArray(raw.groups) ? (raw.groups as BotGroupsMigrateInput["groups"]) : [],
		plans: typeof raw.plans === "object" && raw.plans !== null && !Array.isArray(raw.plans) ? (raw.plans as BotGroupsMigrateInput["plans"]) : {},
	};
}

export function registerBotGroupsIpc(deps: BotGroupsIpcDeps): () => void {
	const { store, appLogger } = deps;

	ipcMain.handle(ipcChannels.botGroupsGetSnapshot, async (): Promise<BotGroupsSnapshot> => store.ensureLoaded());

	ipcMain.handle(ipcChannels.botGroupsSaveGroup, async (_event, input: unknown): Promise<BotGroupsSnapshot> => {
		const snapshot = await store.saveGroup(input);
		void appLogger.info("botGroups", "Saved bot group", { count: snapshot.groups.length });
		return snapshot;
	});

	ipcMain.handle(ipcChannels.botGroupsDeleteGroup, async (_event, groupId: unknown): Promise<BotGroupsSnapshot> => {
		const id = parseGroupId(groupId);
		const snapshot = await store.deleteGroup(id);
		void appLogger.info("botGroups", "Deleted bot group", { groupId: id });
		return snapshot;
	});

	ipcMain.handle(ipcChannels.botGroupsSavePlan, async (_event, input: unknown): Promise<BotGroupsSnapshot> => store.savePlan(input));

	ipcMain.handle(ipcChannels.botGroupsDeletePlan, async (_event, groupId: unknown): Promise<BotGroupsSnapshot> => store.deletePlan(parseGroupId(groupId)));

	ipcMain.handle(ipcChannels.botGroupsMigrate, async (_event, input: unknown): Promise<BotGroupsSnapshot> => {
		const snapshot = await store.migrate(parseMigrateInput(input));
		void appLogger.info("botGroups", "Migrated bot groups from renderer", { groups: snapshot.groups.length, plans: Object.keys(snapshot.plans).length });
		return snapshot;
	});

	return () => {
		ipcMain.removeHandler(ipcChannels.botGroupsGetSnapshot);
		ipcMain.removeHandler(ipcChannels.botGroupsSaveGroup);
		ipcMain.removeHandler(ipcChannels.botGroupsDeleteGroup);
		ipcMain.removeHandler(ipcChannels.botGroupsSavePlan);
		ipcMain.removeHandler(ipcChannels.botGroupsDeletePlan);
		ipcMain.removeHandler(ipcChannels.botGroupsMigrate);
	};
}
