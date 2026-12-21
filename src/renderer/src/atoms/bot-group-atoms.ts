import { atom } from "jotai";
import { type BotGroup, normalizeBotGroup } from "../utils/botGroups";
import type { BotGroupPlan } from "../utils/botGroupOrchestrator";
import { closeWorkspacePageAtom, openWorkspacePageAtom, workspacePageTabStateAtom } from "./workspace-page-atoms";

const BOT_GROUPS_STORAGE_KEY = "pideck.botGroups.v1";
const BOT_GROUP_PLANS_STORAGE_KEY = "pideck.botGroupPlans.v1";

function loadLegacyBotGroups(): BotGroup[] {
	if (typeof window === "undefined") return [];
	try {
		const raw = window.localStorage.getItem(BOT_GROUPS_STORAGE_KEY);
		if (!raw) return [];
		const parsed: unknown = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		return parsed.map(normalizeBotGroup).filter((item): item is BotGroup => item !== null);
	} catch {
		return [];
	}
}

function loadLegacyBotGroupPlans(): Record<string, BotGroupPlan> {
	if (typeof window === "undefined") return {};
	try {
		const raw = window.localStorage.getItem(BOT_GROUP_PLANS_STORAGE_KEY);
		if (!raw) return {};
		const parsed: unknown = JSON.parse(raw);
		return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, BotGroupPlan>) : {};
	} catch {
		return {};
	}
}

function saveFallbackGroups(groups: readonly BotGroup[]): void {
	if (typeof window === "undefined") return;
	try {
		window.localStorage.setItem(BOT_GROUPS_STORAGE_KEY, JSON.stringify(groups));
	} catch {
		// 存储不可用时仅在内存态生效
	}
}

function saveFallbackPlans(plans: Record<string, BotGroupPlan>): void {
	if (typeof window === "undefined") return;
	try {
		window.localStorage.setItem(BOT_GROUP_PLANS_STORAGE_KEY, JSON.stringify(plans));
	} catch {
		// 存储不可用时仅在内存态生效
	}
}

function getBotGroupsBridge() {
	if (typeof window === "undefined") return undefined;
	return window.piDesktop?.botGroups;
}

export const botGroupsAtom = atom<BotGroup[]>(loadLegacyBotGroups());
export const botGroupPlansAtom = atom<Record<string, BotGroupPlan>>(loadLegacyBotGroupPlans());
export const botGroupsHydratedAtom = atom<boolean>(false);

/** 从主进程 JSON store 拉取快照；若主进程尚未迁移且 localStorage 有旧数据，则幂等迁入一次。 */
export const hydrateBotGroupsAtom = atom(null, async (_get, set) => {
	const bridge = getBotGroupsBridge();
	if (!bridge) {
		set(botGroupsHydratedAtom, true);
		return;
	}
	try {
		let snapshot = await bridge.getSnapshot();
		if (!snapshot.migratedFromLocal) {
			const legacyGroups = loadLegacyBotGroups();
			const legacyPlans = loadLegacyBotGroupPlans();
			snapshot = await bridge.migrate({ groups: legacyGroups, plans: legacyPlans });
		}
		set(botGroupsAtom, snapshot.groups);
		set(botGroupPlansAtom, snapshot.plans);
		set(botGroupsHydratedAtom, true);
	} catch {
		set(botGroupsHydratedAtom, true);
	}
});

export const applyBotGroupsSnapshotAtom = atom(null, (_get, set, snapshot: { groups: BotGroup[]; plans: Record<string, BotGroupPlan> }) => {
	set(botGroupsAtom, snapshot.groups);
	set(botGroupPlansAtom, snapshot.plans);
});

export const upsertBotGroupPlanAtom = atom(null, (get, set, plan: BotGroupPlan) => {
	const next = { ...get(botGroupPlansAtom), [plan.groupId]: plan };
	set(botGroupPlansAtom, next);
	const bridge = getBotGroupsBridge();
	if (bridge) {
		void bridge
			.savePlan(plan)
			.then((snapshot) => set(applyBotGroupsSnapshotAtom, snapshot))
			.catch(() => saveFallbackPlans(next));
	} else {
		saveFallbackPlans(next);
	}
});

export const upsertBotGroupAtom = atom(null, (get, set, next: BotGroup) => {
	const current = get(botGroupsAtom);
	const exists = current.some((g) => g.id === next.id);
	const updated = exists ? current.map((g) => (g.id === next.id ? next : g)) : [next, ...current];
	set(botGroupsAtom, updated);
	const bridge = getBotGroupsBridge();
	if (bridge) {
		void bridge
			.saveGroup(next)
			.then((snapshot) => set(applyBotGroupsSnapshotAtom, snapshot))
			.catch(() => saveFallbackGroups(updated));
	} else {
		saveFallbackGroups(updated);
	}
});

export const deleteBotGroupAtom = atom(null, (get, set, groupId: string) => {
	const updated = get(botGroupsAtom).filter((g) => g.id !== groupId);
	const nextPlans = { ...get(botGroupPlansAtom) };
	delete nextPlans[groupId];
	set(botGroupsAtom, updated);
	set(botGroupPlansAtom, nextPlans);
	const bridge = getBotGroupsBridge();
	if (bridge) {
		void bridge
			.deleteGroup(groupId)
			.then((snapshot) => set(applyBotGroupsSnapshotAtom, snapshot))
			.catch(() => {
				saveFallbackGroups(updated);
				saveFallbackPlans(nextPlans);
			});
	} else {
		saveFallbackGroups(updated);
		saveFallbackPlans(nextPlans);
	}
});

export const botGroupsPageOpenAtom = atom((get) => get(workspacePageTabStateAtom).tabs.includes("botGroups"));

export const openBotGroupsPageAtom = atom(null, (_get, set) => {
	set(openWorkspacePageAtom, "botGroups");
});

export const closeBotGroupsPageAtom = atom(null, (_get, set) => {
	set(closeWorkspacePageAtom, "botGroups");
});
