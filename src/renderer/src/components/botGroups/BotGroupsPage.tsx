import { useAtomValue, useSetAtom } from "jotai";
import { Download, Eye, ListChecks, Play, Plus, Trash2, Upload, Users } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { agentProfilesAtom } from "../../atoms/agent-atoms";
import { botGroupPlansAtom, botGroupsAtom, botGroupsPageOpenAtom, deleteBotGroupAtom, upsertBotGroupAtom, upsertBotGroupPlanAtom } from "../../atoms/bot-group-atoms";
import { t } from "../../i18n";
import { cn } from "../../lib/utils";
import type { Project } from "../../../../shared/types";
import {
	BOT_GROUP_DEFAULT_MAX_AUTO_ROUNDS,
	BOT_GROUP_MAX_AUTO_ROUNDS,
	BOT_GROUP_MIN_AUTO_ROUNDS,
	BOT_GROUP_MIN_MEMBERS,
	BOT_GROUP_TEMPLATES,
	buildGroupCollaborationPrompt,
	clampMaxAutoRounds,
	sanitizeBranchInput,
	usesStandaloneClonePolicy,
	type BotGroup,
	type BotGroupHandoffMode,
	type BotGroupTemplate,
} from "../../utils/botGroups";
import { attachStepSession, createGroupPlan, parseCoordinatorPlan, pausePlan, resolveFailedStep, setPlanArchived, setPlanAutoHandoff, startOrResumePlan, stopPlan, transitionPlanStep, type BotGroupStepResolution, type BotGroupStepStatus } from "../../utils/botGroupOrchestrator";
import { exportBotGroupAsPiBotTeam, parsePiBotTeamJson } from "../../utils/pibotTeamCodec";
import { showNotice } from "../../utils/notice";
import { Button } from "../ui-shadcn/button";
import { AgentIcon } from "../agents/AgentIcon";
import { BotGroupMemoryPreview } from "./BotGroupMemoryPreview";
import { BotGroupPlanCard } from "./BotGroupPlanCard";
import { useBotGroupAutoHandoff } from "./useBotGroupAutoHandoff";

export interface BotGroupsPageProps {
	active: boolean;
	activeProject?: Project;
	onStartGroupSession: (coordinatorAgentId: string, prompt: string) => Promise<{ projectId: string; sessionId: string } | null>;
	onOpenSession?: (projectId: string, sessionId: string) => void;
}

/** 未打开「群聊」Tab 时不挂载内部实现，避免任何 atom 订阅、hydrate 或渲染开销。 */
export function BotGroupsPage(props: BotGroupsPageProps) {
	const open = useAtomValue(botGroupsPageOpenAtom);
	if (!open) return null;
	return <BotGroupsPageContent {...props} />;
}

function BotGroupsPageContent({ active, activeProject, onStartGroupSession, onOpenSession }: BotGroupsPageProps) {
	const groups = useAtomValue(botGroupsAtom);
	const plansByGroup = useAtomValue(botGroupPlansAtom);
	const agents = useAtomValue(agentProfilesAtom);
	const upsertGroup = useSetAtom(upsertBotGroupAtom);
	const upsertPlan = useSetAtom(upsertBotGroupPlanAtom);
	const deleteGroup = useSetAtom(deleteBotGroupAtom);
	const importInputRef = useRef<HTMLInputElement | null>(null);

	const [creating, setCreating] = useState(false);
	const [editingId, setEditingId] = useState<string | null>(null);
	const [name, setName] = useState("");
	const [description, setDescription] = useState("");
	const [selectedIds, setSelectedIds] = useState<string[]>([]);
	const [watchingIds, setWatchingIds] = useState<string[]>([]);
	const [handoffMode, setHandoffMode] = useState<BotGroupHandoffMode>("coordinator-hub");
	const [coordinatorId, setCoordinatorId] = useState<string>("");
	const [maxAutoRounds, setMaxAutoRounds] = useState<number>(BOT_GROUP_DEFAULT_MAX_AUTO_ROUNDS);
	const [planImportGroupId, setPlanImportGroupId] = useState<string | null>(null);
	const [planImportText, setPlanImportText] = useState("");
	const [memoryGroupId, setMemoryGroupId] = useState<string | null>(null);
	const [previewPromptGroupId, setPreviewPromptGroupId] = useState<string | null>(null);

	const agentMap = useMemo(() => new Map(agents.map((a) => [a.id, a])), [agents]);
	const { pendingHandoffs, confirmHandoff, dismissHandoff } = useBotGroupAutoHandoff({ groups, plansByGroup, agentMap, onStartGroupSession });
	const canUseProjectGit = Boolean(activeProject && activeProject.kind !== "chat" && typeof activeProject.path === "string" && activeProject.path.trim().length > 0);
	const standaloneCloneOnly = usesStandaloneClonePolicy(activeProject);

	const resetForm = () => {
		setCreating(false);
		setEditingId(null);
		setName("");
		setDescription("");
		setSelectedIds([]);
		setWatchingIds([]);
		setHandoffMode("coordinator-hub");
		setCoordinatorId("");
		setMaxAutoRounds(BOT_GROUP_DEFAULT_MAX_AUTO_ROUNDS);
	};

	const openCreate = (template?: BotGroupTemplate) => {
		setEditingId(null);
		setCreating(true);
		setName(template ? t(template.nameKey) : "");
		setDescription(template ? t(template.descKey) : "");
		const initialMembers = agents.slice(0, Math.min(agents.length, template ? template.memberRoles.length : 2)).map((a) => a.id);
		setSelectedIds(initialMembers);
		setWatchingIds(initialMembers[0] ? [initialMembers[0]] : []);
		setHandoffMode("coordinator-hub");
		setCoordinatorId(initialMembers[0] ?? "");
		setMaxAutoRounds(template?.defaultMaxAutoRounds ?? BOT_GROUP_DEFAULT_MAX_AUTO_ROUNDS);
	};

	const openEdit = (group: BotGroup) => {
		setCreating(true);
		setEditingId(group.id);
		setName(group.name);
		setDescription(group.description);
		setSelectedIds(group.memberAgentIds);
		setWatchingIds(group.watchingMemberIds ?? []);
		setHandoffMode(group.handoffMode ?? "coordinator-hub");
		setCoordinatorId(group.coordinatorAgentId);
		setMaxAutoRounds(group.maxAutoRounds);
	};

	const toggleMember = (id: string) => {
		setSelectedIds((prev) => {
			if (prev.includes(id)) {
				const next = prev.filter((item) => item !== id);
				setWatchingIds((w) => w.filter((item) => item !== id));
				if (coordinatorId === id) setCoordinatorId(next[0] ?? "");
				return next;
			}
			const next = [...prev, id];
			if (!coordinatorId) setCoordinatorId(id);
			return next;
		});
	};

	const toggleWatching = (id: string) => {
		setWatchingIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
	};

	const handleSave = () => {
		const trimmed = name.trim();
		if (!trimmed) {
			showNotice(t("botGroups.nameRequired"), 3000, "warning");
			return;
		}
		if (selectedIds.length < BOT_GROUP_MIN_MEMBERS) {
			showNotice(t("botGroups.minMembersWarning"), 3000, "warning");
			return;
		}
		const now = Date.now();
		const existing = editingId ? groups.find((g) => g.id === editingId) : undefined;
		upsertGroup({
			id: editingId ?? `group-${now}`,
			name: trimmed,
			description: description.trim(),
			memberAgentIds: selectedIds,
			coordinatorAgentId: selectedIds.includes(coordinatorId) ? coordinatorId : selectedIds[0],
			...(watchingIds.filter((id) => selectedIds.includes(id)).length > 0 ? { watchingMemberIds: watchingIds.filter((id) => selectedIds.includes(id)) } : {}),
			handoffMode,
			maxAutoRounds: clampMaxAutoRounds(maxAutoRounds),
			createdAt: existing?.createdAt ?? now,
			updatedAt: now,
		});
		showNotice(t("botGroups.saved"), 2000);
		resetForm();
	};

	const handleExportGroup = (group: BotGroup) => {
		const doc = exportBotGroupAsPiBotTeam(group, agents);
		const blob = new Blob([JSON.stringify(doc, null, 2)], { type: "application/json" });
		const url = URL.createObjectURL(blob);
		const a = document.createElement("a");
		a.href = url;
		a.download = `${group.name.replace(/[<>:"/\\|?*]+/g, "_") || "team"}.pibot.json`;
		a.click();
		URL.revokeObjectURL(url);
		showNotice(t("botGroups.exported"), 2000);
	};

	const handleImportFile = async (file: File | undefined) => {
		if (!file) return;
		const parsed = parsePiBotTeamJson(await file.text(), "zh");
		if (!parsed.ok) {
			showNotice(t("botGroups.importFailed", { error: parsed.error }), 4000, "error");
			return;
		}
		if (parsed.groups.length === 0) {
			showNotice(t("botGroups.importNoGroups"), 3000, "warning");
			return;
		}
		const now = Date.now();
		for (const item of parsed.groups) {
			const matchedMembers = item.memberRefs.filter((id) => agentMap.has(id));
			const fallbackMembers = matchedMembers.length >= BOT_GROUP_MIN_MEMBERS ? matchedMembers : agents.slice(0, Math.min(agents.length, Math.max(BOT_GROUP_MIN_MEMBERS, item.memberRefs.length))).map((a) => a.id);
			if (fallbackMembers.length < BOT_GROUP_MIN_MEMBERS) continue;
			upsertGroup({
				id: `group-${now}-${Math.random().toString(36).slice(2, 6)}`,
				name: item.name,
				description: item.description,
				memberAgentIds: fallbackMembers,
				coordinatorAgentId: fallbackMembers.includes(item.coordinatorRef) ? item.coordinatorRef : fallbackMembers[0],
				maxAutoRounds: clampMaxAutoRounds(item.maxAutoRounds),
				createdAt: now,
				updatedAt: now,
			});
		}
		showNotice(t("botGroups.imported"), 2500);
	};

	const handleCreatePlan = (group: BotGroup) => {
		const memberIds = group.memberAgentIds.filter((id) => agentMap.has(id));
		if (memberIds.length === 0) return;
		const coordId = memberIds.includes(group.coordinatorAgentId) ? group.coordinatorAgentId : memberIds[0];
		const others = memberIds.filter((id) => id !== coordId);
		const steps = [
			{ id: "step-plan", title: t("botGroups.defaultStepPlan"), ownerAgentId: coordId, dependsOn: [] as string[] },
			...others.map((id, idx) => ({
				id: `step-${idx + 1}`,
				title: t("botGroups.defaultStepExec", { name: agentMap.get(id)?.name ?? id }),
				ownerAgentId: id,
				dependsOn: ["step-plan"],
				parallel: others.length > 1,
			})),
			{ id: "step-summary", title: t("botGroups.defaultStepSummary"), ownerAgentId: coordId, dependsOn: others.map((_, idx) => `step-${idx + 1}`) },
		];
		upsertPlan(createGroupPlan({ id: `plan-${Date.now()}`, groupId: group.id, title: `${group.name} · ${t("botGroups.planLabel")}`, maxAutoRounds: group.maxAutoRounds, steps }));
	};

	const handleImportPlan = (group: BotGroup) => {
		const members = group.memberAgentIds.map((id) => agentMap.get(id)).filter((a): a is NonNullable<typeof a> => a !== undefined);
		const parsed = parseCoordinatorPlan(
			planImportText,
			group,
			members.map((m) => ({ id: m.id, name: m.name })),
		);
		if (!parsed.ok) {
			showNotice(t(`botGroups.importPlanError.${parsed.error}`), 3500, "warning");
			return;
		}
		upsertPlan(parsed.plan);
		setPlanImportGroupId(null);
		setPlanImportText("");
		showNotice(t("botGroups.importPlanSuccess", { count: parsed.plan.steps.length }), 2500);
	};

	const handleRunStep = async (groupId: string, stepId: string, ownerAgentId: string, prompt: string) => {
		const plan = plansByGroup[groupId];
		if (!plan) return;
		const running = transitionPlanStep(plan, stepId, "running");
		upsertPlan(running);
		const created = await onStartGroupSession(ownerAgentId, prompt);
		if (created) {
			upsertPlan(attachStepSession(running, stepId, { sessionId: created.sessionId, projectId: created.projectId }));
		}
	};

	const handleBindBranch = (groupId: string, stepId: string, rawBranch: string) => {
		const plan = plansByGroup[groupId];
		const branch = sanitizeBranchInput(rawBranch);
		if (!plan || !branch) {
			showNotice(t("botGroups.invalidBranchName"), 2500, "warning");
			return;
		}
		upsertPlan(attachStepSession(plan, stepId, { worktreeBranch: branch }));
		showNotice(t("botGroups.branchBound", { branch }), 2500);
	};

	const handleCreateWorktree = async (groupId: string, stepId: string, rawBranch: string) => {
		const plan = plansByGroup[groupId];
		if (!plan || !activeProject || !canUseProjectGit) return;
		if (standaloneCloneOnly) {
			showNotice(t("botGroups.standaloneCloneHint"), 4000, "warning");
			return;
		}
		const branch = sanitizeBranchInput(rawBranch);
		if (!branch) {
			showNotice(t("botGroups.invalidBranchName"), 2500, "warning");
			return;
		}
		try {
			const entry = await window.piDesktop.git.worktreeCreate(activeProject.id, branch);
			upsertPlan(attachStepSession(plan, stepId, { worktreeBranch: entry.branch || branch }));
			showNotice(t("botGroups.worktreeCreated", { branch: entry.branch || branch }), 2500);
		} catch (error) {
			showNotice(t("botGroups.worktreeCreateFailed", { error: error instanceof Error ? error.message : String(error) }), 4000, "error");
		}
	};

	const handleStart = (group: BotGroup) => {
		const memberNames = group.memberAgentIds
			.map((id) => {
				const agent = agentMap.get(id);
				return agent ? { id: agent.id, name: agent.name, description: agent.description, norms: agent.norms } : null;
			})
			.filter((item): item is { id: string; name: string; description: string; norms: string[] | undefined } => item !== null);
		if (memberNames.length === 0) return;
		const resolvedCoordinator = memberNames.some((m) => m.id === group.coordinatorAgentId) ? group.coordinatorAgentId : memberNames[0].id;
		const prompt = buildGroupCollaborationPrompt(group, memberNames);
		void onStartGroupSession(resolvedCoordinator, prompt);
	};

	return (
		<div className={cn("flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-bg-page", !active && "hidden")}>
			<div className="shrink-0 border-b border-border/50 px-6 py-4">
				<div className="flex flex-wrap items-center justify-between gap-3">
					<div className="min-w-0">
						<h1 className="flex items-center gap-2 text-lg font-semibold text-foreground">
							<Users className="size-5 text-muted-foreground" aria-hidden="true" />
							{t("botGroups.title")}
						</h1>
						<p className="mt-1 text-caption text-muted-foreground">{t("botGroups.subtitle")}</p>
					</div>
					<div className="flex items-center gap-2">
						<input
							ref={importInputRef}
							type="file"
							accept=".json,.pibot"
							className="hidden"
							onChange={(e) => {
								void handleImportFile(e.target.files?.[0]);
								e.target.value = "";
							}}
						/>
						<Button type="button" variant="outline" size="sm" onClick={() => importInputRef.current?.click()}>
							<Upload className="size-4" aria-hidden="true" />
							{t("botGroups.import")}
						</Button>
						<Button type="button" size="sm" onClick={() => openCreate()}>
							<Plus className="size-4" aria-hidden="true" />
							{t("botGroups.create")}
						</Button>
					</div>
				</div>
			</div>

			{/* scroll-ok: nested —— 多区块混合页面（创建表单 / 固定模板卡片 / 多列群组网格），非单列列表无法直接套 VirtualStack。 */}
			<div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
				{creating ? (
					<div className="mx-auto max-w-2xl rounded-xl border border-border bg-card p-5 shadow-xs">
						<h2 className="text-sm font-semibold text-foreground">{editingId ? t("botGroups.editTitle") : t("botGroups.createTitle")}</h2>
						<div className="mt-4 flex flex-col gap-4">
							<label className="flex flex-col gap-1.5 text-caption text-foreground">
								<span>{t("botGroups.fieldName")}</span>
								<input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder={t("botGroups.fieldNamePlaceholder")} className="h-9 rounded-md border border-border bg-background px-3 text-sm outline-none focus:border-ring" />
							</label>
							<label className="flex flex-col gap-1.5 text-caption text-foreground">
								<span>{t("botGroups.fieldDesc")}</span>
								<input type="text" value={description} onChange={(e) => setDescription(e.target.value)} placeholder={t("botGroups.fieldDescPlaceholder")} className="h-9 rounded-md border border-border bg-background px-3 text-sm outline-none focus:border-ring" />
							</label>
							<div className="flex flex-col gap-1.5">
								<span className="text-caption text-foreground">{t("botGroups.fieldMembers")}</span>
								<div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
									{agents.map((agent) => {
										const checked = selectedIds.includes(agent.id);
										const isCoord = checked && coordinatorId === agent.id;
										return (
											<div key={agent.id} className={cn("flex items-center gap-2 rounded-lg border p-2.5 transition-colors", checked ? "border-ring bg-accent/50" : "border-border/70 bg-background")}>
												<button type="button" onClick={() => toggleMember(agent.id)} className="flex min-w-0 flex-1 items-center gap-2 text-left">
													<input type="checkbox" checked={checked} readOnly className="size-3.5 accent-primary" />
													<AgentIcon icon={agent.icon} className="size-4 shrink-0" />
													<span className="min-w-0 flex-1 truncate text-caption font-medium text-foreground">{agent.name}</span>
												</button>
												{checked && (
													<div className="flex shrink-0 items-center gap-1">
														<button
															type="button"
															onClick={() => toggleWatching(agent.id)}
															className={cn("rounded px-1.5 py-0.5 text-micro transition-colors", watchingIds.includes(agent.id) ? "bg-amber-500/20 text-amber-700 dark:text-amber-300" : "bg-muted text-muted-foreground hover:text-foreground")}
															title={t("botGroups.watchingHint")}
														>
															{t("botGroups.watchingBadge")}
														</button>
														<button type="button" onClick={() => setCoordinatorId(agent.id)} className={cn("rounded px-1.5 py-0.5 text-micro transition-colors", isCoord ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:text-foreground")}>
															{isCoord ? t("botGroups.coordinator") : t("botGroups.setCoordinator")}
														</button>
													</div>
												)}
											</div>
										);
									})}
								</div>
							</div>
							<div className="flex flex-wrap gap-4">
								<label className="flex max-w-xs flex-col gap-1.5 text-caption text-foreground">
									<span>{t("botGroups.fieldMaxRounds")}</span>
									<input type="number" min={BOT_GROUP_MIN_AUTO_ROUNDS} max={BOT_GROUP_MAX_AUTO_ROUNDS} value={maxAutoRounds} onChange={(e) => setMaxAutoRounds(clampMaxAutoRounds(Number(e.target.value)))} className="h-9 rounded-md border border-border bg-background px-3 text-sm outline-none focus:border-ring" />
								</label>
								<label className="flex max-w-xs flex-col gap-1.5 text-caption text-foreground">
									<span>{t("botGroups.fieldHandoffMode")}</span>
									<select value={handoffMode} onChange={(e) => setHandoffMode(e.target.value as BotGroupHandoffMode)} className="h-9 rounded-md border border-border bg-background px-3 text-sm outline-none focus:border-ring">
										<option value="coordinator-hub">{t("botGroups.handoffMode.coordinatorHub")}</option>
										<option value="all-members">{t("botGroups.handoffMode.allMembers")}</option>
									</select>
								</label>
							</div>
							<div className="flex items-center justify-end gap-2 pt-2">
								<Button type="button" variant="ghost" size="sm" onClick={resetForm}>
									{t("common.cancel")}
								</Button>
								<Button type="button" size="sm" onClick={handleSave}>
									{t("common.save")}
								</Button>
							</div>
						</div>
					</div>
				) : (
					<div className="flex flex-col gap-6">
						<section>
							<h2 className="mb-3 text-caption font-medium text-muted-foreground">{t("botGroups.templatesTitle")}</h2>
							<div className="grid grid-cols-1 gap-3 md:grid-cols-2">
								{BOT_GROUP_TEMPLATES.map((tpl) => (
									<div key={tpl.id} className="flex flex-col justify-between gap-3 rounded-xl border border-border/70 bg-card/80 p-4">
										<div>
											<div className="text-sm font-medium text-foreground">{t(tpl.nameKey)}</div>
											<p className="mt-1 text-caption text-muted-foreground">{t(tpl.descKey)}</p>
											<div className="mt-2.5 flex flex-wrap gap-1.5">
												{tpl.memberRoles.map((role) => (
													<span key={role.roleName} className="rounded-md bg-muted px-2 py-0.5 text-micro text-muted-foreground">
														{role.roleName}
													</span>
												))}
											</div>
										</div>
										<div className="flex justify-end">
											<Button type="button" variant="outline" size="xs" onClick={() => openCreate(tpl)}>
												<Plus className="size-3.5" aria-hidden="true" />
												{t("botGroups.useTemplate")}
											</Button>
										</div>
									</div>
								))}
							</div>
						</section>

						<section>
							<h2 className="mb-3 text-caption font-medium text-muted-foreground">{t("botGroups.myGroupsTitle")}</h2>
							{groups.length === 0 ? (
								<div className="rounded-xl border border-dashed border-border/70 px-6 py-10 text-center text-caption text-muted-foreground">{t("botGroups.empty")}</div>
							) : (
								<div className="grid grid-cols-1 gap-3 md:grid-cols-2">
									{groups.map((group) => {
										const coord = agentMap.get(group.coordinatorAgentId);
										return (
											<div key={group.id} className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-card p-4">
												<div>
													<div className="flex items-center justify-between gap-2">
														<span className="truncate text-sm font-semibold text-foreground">{group.name}</span>
														<span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-micro text-muted-foreground">{t("botGroups.maxRoundsBadge", { count: group.maxAutoRounds })}</span>
													</div>
													{group.description && <p className="mt-1 text-caption text-muted-foreground">{group.description}</p>}
													<div className="mt-2.5 flex flex-wrap items-center gap-1.5">
														{group.memberAgentIds.map((id) => {
															const agent = agentMap.get(id);
															if (!agent) return null;
															const isCoord = id === coord?.id;
															const isWatching = group.watchingMemberIds?.includes(id) === true;
															return (
																<span key={id} className={cn("inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-micro", isCoord ? "bg-primary/15 text-foreground" : "bg-muted text-muted-foreground")}>
																	<AgentIcon icon={agent.icon} className="size-3 shrink-0" />
																	{agent.name}
																	{isCoord && ` · ${t("botGroups.coordinator")}`}
																	{isWatching && ` · ${t("botGroups.watchingBadge")}`}
																</span>
															);
														})}
													</div>
												</div>
												<div className="flex flex-wrap items-center justify-end gap-1.5">
													<Button type="button" variant="ghost" size="icon-xs" title={t("botGroups.export")} aria-label={t("botGroups.export")} onClick={() => handleExportGroup(group)}>
														<Download className="size-3.5 text-muted-foreground" aria-hidden="true" />
													</Button>
													<Button type="button" variant="ghost" size="icon-xs" title={t("common.delete")} aria-label={t("common.delete")} onClick={() => deleteGroup(group.id)}>
														<Trash2 className="size-3.5 text-muted-foreground" aria-hidden="true" />
													</Button>
													<Button type="button" variant="outline" size="xs" onClick={() => handleCreatePlan(group)}>
														<ListChecks className="size-3" aria-hidden="true" />
														{t("botGroups.createPlan")}
													</Button>
													<Button
														type="button"
														variant="ghost"
														size="xs"
														onClick={() => {
															setPlanImportGroupId((prev) => (prev === group.id ? null : group.id));
															setPlanImportText("");
														}}
													>
														{t("botGroups.importPlan")}
													</Button>
													<Button type="button" variant="ghost" size="xs" onClick={() => setPreviewPromptGroupId((prev) => (prev === group.id ? null : group.id))}>
														<Eye className="size-3" aria-hidden="true" />
														{t("botGroups.previewPrompt")}
													</Button>
													<Button type="button" variant="ghost" size="xs" onClick={() => openEdit(group)}>
														{t("agentMarket.edit")}
													</Button>
													<Button type="button" size="xs" onClick={() => handleStart(group)}>
														<Play className="size-3" aria-hidden="true" />
														{t("botGroups.start")}
													</Button>
												</div>
												{previewPromptGroupId === group.id && (
													<>
														{/* scroll-ok: text —— 单一文本块（pre），预览群组协作提示词原文。 */}
														<pre className="mt-2 max-h-48 overflow-auto rounded-lg border border-border/60 bg-muted/30 p-3 font-mono text-micro whitespace-pre-wrap text-foreground/90">
															{buildGroupCollaborationPrompt(
																group,
																group.memberAgentIds
																	.map((id) => agentMap.get(id))
																	.filter((a): a is NonNullable<typeof a> => a !== undefined)
																	.map((a) => ({ id: a.id, name: a.name, description: a.description, norms: a.norms })),
															)}
														</pre>
													</>
												)}
												{planImportGroupId === group.id && (
													<div className="mt-2 flex flex-col gap-2 rounded-lg border border-border/60 bg-background/70 p-3">
														<textarea value={planImportText} onChange={(e) => setPlanImportText(e.target.value)} placeholder={t("botGroups.importPlanPlaceholder")} rows={5} className="w-full resize-y rounded-md border border-border bg-background p-2 font-mono text-micro outline-none focus:border-ring" />
														<div className="flex items-center justify-end gap-1.5">
															<Button type="button" variant="ghost" size="xs" onClick={() => setPlanImportGroupId(null)}>
																{t("common.cancel")}
															</Button>
															<Button type="button" size="xs" onClick={() => handleImportPlan(group)}>
																{t("botGroups.importPlanConfirm")}
															</Button>
														</div>
													</div>
												)}
												{plansByGroup[group.id] && (
													<div className="mt-2">
														<BotGroupPlanCard
															plan={plansByGroup[group.id]}
															memberIds={group.memberAgentIds}
															agentMap={agentMap}
															canCreateWorktree={canUseProjectGit && !standaloneCloneOnly}
															standaloneCloneOnly={standaloneCloneOnly}
															canExportMemory={Boolean(activeProject)}
															activeProjectId={activeProject?.id}
															pendingHandoff={pendingHandoffs[group.id]}
															onStartOrResume={() => upsertPlan(startOrResumePlan(plansByGroup[group.id]))}
															onPause={() => upsertPlan(pausePlan(plansByGroup[group.id]))}
															onStop={() => upsertPlan(stopPlan(plansByGroup[group.id]))}
															onToggleAutoHandoff={(enabled) => upsertPlan(setPlanAutoHandoff(plansByGroup[group.id], enabled))}
															onStepStatus={(stepId: string, status: BotGroupStepStatus) => upsertPlan(transitionPlanStep(plansByGroup[group.id], stepId, status))}
															onResolveFailed={(stepId: string, resolution: BotGroupStepResolution, newOwnerAgentId?: string) => upsertPlan(resolveFailedStep(plansByGroup[group.id], stepId, resolution, { newOwnerAgentId }))}
															onRunStep={(stepId, ownerAgentId, prompt) => void handleRunStep(group.id, stepId, ownerAgentId, prompt)}
															onOpenSession={(projectId, sessionId) => {
																if (projectId && onOpenSession) onOpenSession(projectId, sessionId);
															}}
															onCreateWorktree={(stepId, branchName) => void handleCreateWorktree(group.id, stepId, branchName)}
															onBindBranch={(stepId, branchName) => handleBindBranch(group.id, stepId, branchName)}
															onConfirmHandoff={() => void confirmHandoff(group.id)}
															onDismissHandoff={() => dismissHandoff(group.id)}
															onOpenMemoryExport={() => setMemoryGroupId((prev) => (prev === group.id ? null : group.id))}
															onToggleArchive={(archived) => upsertPlan(setPlanArchived(plansByGroup[group.id], archived))}
														/>
														{memoryGroupId === group.id && activeProject && <BotGroupMemoryPreview plan={plansByGroup[group.id]} project={activeProject} onClose={() => setMemoryGroupId(null)} />}
													</div>
												)}
											</div>
										);
									})}
								</div>
							)}
						</section>
					</div>
				)}
			</div>
		</div>
	);
}
