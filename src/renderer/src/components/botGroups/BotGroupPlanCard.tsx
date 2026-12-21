import { useState } from "react";
import { AlertCircle, Archive, BookMarked, CheckCircle2, CircleDashed, ClipboardCopy, ExternalLink, GitBranch, Loader2, Pause, Play, RotateCcw, SkipForward, Square } from "lucide-react";
import type { AgentProfile } from "../../../../shared/types";
import { t } from "../../i18n";
import { cn } from "../../lib/utils";
import { writeClipboard } from "../../utils/clipboard";
import { showNotice } from "../../utils/notice";
import { buildStepWorktreeBranch, sanitizeBranchInput } from "../../utils/botGroups";
import { formatUnfinishedPlanSummary, getReadyPlanSteps, type BotGroupPlan, type BotGroupStepResolution, type BotGroupStepStatus } from "../../utils/botGroupOrchestrator";
import { AgentIcon } from "../agents/AgentIcon";
import { Button } from "../ui-shadcn/button";
import type { PendingGroupHandoff } from "./useBotGroupAutoHandoff";

export type BotGroupPlanCardProps = {
	plan: BotGroupPlan;
	memberIds: readonly string[];
	agentMap: ReadonlyMap<string, AgentProfile>;
	canCreateWorktree?: boolean;
	standaloneCloneOnly?: boolean;
	canExportMemory?: boolean;
	activeProjectId?: string;
	pendingHandoff?: PendingGroupHandoff;
	onStartOrResume: () => void;
	onPause: () => void;
	onStop: () => void;
	onToggleAutoHandoff: (enabled: boolean) => void;
	onStepStatus: (stepId: string, status: BotGroupStepStatus) => void;
	onResolveFailed: (stepId: string, resolution: BotGroupStepResolution, newOwnerAgentId?: string) => void;
	onRunStep: (stepId: string, ownerAgentId: string, prompt: string) => void;
	onOpenSession?: (projectId: string | undefined, sessionId: string) => void;
	onCreateWorktree?: (stepId: string, branchName: string) => void;
	onBindBranch?: (stepId: string, branchName: string) => void;
	onConfirmHandoff?: () => void;
	onDismissHandoff?: () => void;
	onOpenMemoryExport?: () => void;
	onToggleArchive?: (archived: boolean) => void;
};

const STATUS_BADGE: Record<BotGroupPlan["status"], string> = {
	draft: "bg-muted text-muted-foreground",
	running: "bg-primary/15 text-foreground",
	paused: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
	stopped: "bg-destructive/15 text-destructive",
	completed: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
};

function StepIcon({ status }: { status: BotGroupStepStatus }) {
	if (status === "passed") return <CheckCircle2 className="size-4 shrink-0 text-emerald-500" aria-hidden="true" />;
	if (status === "failed") return <AlertCircle className="size-4 shrink-0 text-destructive" aria-hidden="true" />;
	if (status === "running") return <Loader2 className="size-4 shrink-0 animate-pideck-spin text-primary" aria-hidden="true" />;
	if (status === "skipped") return <SkipForward className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />;
	return <CircleDashed className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />;
}

export function BotGroupPlanCard(props: BotGroupPlanCardProps) {
	const { plan, memberIds, agentMap, canCreateWorktree, standaloneCloneOnly, canExportMemory, activeProjectId, pendingHandoff } = props;
	const [reassignChoice, setReassignChoice] = useState<Record<string, string>>({});
	const [editingBranchStepId, setEditingBranchStepId] = useState<string | null>(null);
	const [branchInput, setBranchInput] = useState("");
	const [perspectiveId, setPerspectiveId] = useState<string>("all");
	const readyIds = new Set(getReadyPlanSteps(plan).map((s) => s.id));
	const doneCount = plan.steps.filter((s) => s.status === "passed" || s.status === "skipped").length;
	const hasMemoryEntries = plan.steps.some((s) => s.status === "passed" || Boolean(s.note));
	const hasUnfinished = plan.steps.some((s) => s.status !== "passed" && s.status !== "skipped");
	const ownedIds = perspectiveId === "all" ? null : new Set(plan.steps.filter((s) => s.ownerAgentId === perspectiveId).map((s) => s.id));
	const visibleSteps = ownedIds ? plan.steps.filter((s) => s.ownerAgentId === perspectiveId || s.dependsOn.some((dep) => ownedIds.has(dep))) : plan.steps;
	if (plan.archived) {
		return (
			<div className="flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-muted/20 px-3 py-2 text-micro text-muted-foreground">
				<span className="truncate">
					{plan.title} · {t("botGroups.archivedBadge")}
				</span>
				{props.onToggleArchive && (
					<Button type="button" variant="ghost" size="xs" onClick={() => props.onToggleArchive?.(false)}>
						{t("botGroups.unarchivePlan")}
					</Button>
				)}
			</div>
		);
	}

	return (
		<div className="rounded-xl border border-border bg-card p-4 shadow-xs">
			<div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/50 pb-3">
				<div className="min-w-0">
					<div className="flex items-center gap-2">
						<span className="truncate text-sm font-semibold text-foreground">{plan.title}</span>
						<span className={cn("rounded px-1.5 py-0.5 text-micro font-medium", STATUS_BADGE[plan.status])}>{t(`botGroups.planStatus.${plan.status}`)}</span>
						<span className="text-micro tabular-nums text-muted-foreground">
							{doneCount}/{plan.steps.length}
						</span>
					</div>
					<div className="mt-1 flex flex-wrap items-center gap-3 text-micro text-muted-foreground">
						<span>{t("botGroups.autoRoundsCounter", { current: plan.autoRoundCount, max: plan.maxAutoRounds })}</span>
						<label className="inline-flex cursor-pointer items-center gap-1 select-none">
							<input type="checkbox" checked={plan.autoHandoff === true} onChange={(e) => props.onToggleAutoHandoff(e.target.checked)} className="size-3 accent-primary" />
							<span>{t("botGroups.autoHandoffToggle")}</span>
						</label>
					</div>
				</div>
				<div className="flex flex-wrap items-center gap-1.5">
					{canExportMemory && hasMemoryEntries && props.onOpenMemoryExport && (
						<Button type="button" variant="outline" size="xs" onClick={props.onOpenMemoryExport}>
							<BookMarked className="size-3" aria-hidden="true" />
							{t("botGroups.exportMemory")}
						</Button>
					)}
					{hasUnfinished && (
						<Button
							type="button"
							variant="ghost"
							size="xs"
							onClick={() => {
								const summary = formatUnfinishedPlanSummary(plan, agentMap);
								if (!summary) return;
								void writeClipboard(summary);
								showNotice(t("botGroups.resumeSummaryCopied"), 2000);
							}}
						>
							<ClipboardCopy className="size-3" aria-hidden="true" />
							{t("botGroups.copyResumeSummary")}
						</Button>
					)}
					{plan.status === "completed" && props.onToggleArchive && (
						<Button type="button" variant="ghost" size="xs" onClick={() => props.onToggleArchive?.(true)}>
							<Archive className="size-3" aria-hidden="true" />
							{t("botGroups.archivePlan")}
						</Button>
					)}
					{plan.status !== "running" && plan.status !== "completed" && (
						<Button type="button" size="xs" onClick={props.onStartOrResume}>
							<Play className="size-3" aria-hidden="true" />
							{plan.status === "paused" ? t("botGroups.resume") : t("botGroups.startPlan")}
						</Button>
					)}
					{plan.status === "running" && (
						<Button type="button" variant="outline" size="xs" onClick={props.onPause}>
							<Pause className="size-3" aria-hidden="true" />
							{t("botGroups.pause")}
						</Button>
					)}
					{(plan.status === "running" || plan.status === "paused") && (
						<Button type="button" variant="ghost" size="xs" onClick={props.onStop}>
							<Square className="size-3" aria-hidden="true" />
							{t("botGroups.stop")}
						</Button>
					)}
				</div>
			</div>

			{pendingHandoff && (
				<div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/40 bg-primary/10 px-3 py-2 text-caption">
					<span className="min-w-0 truncate text-foreground">{t("botGroups.pendingHandoffTitle", { name: agentMap.get(pendingHandoff.targetAgentId)?.name ?? pendingHandoff.targetAgentId })}</span>
					<div className="flex shrink-0 items-center gap-1.5">
						<Button type="button" size="xs" onClick={props.onConfirmHandoff}>
							{t("botGroups.confirmHandoff")}
						</Button>
						<Button type="button" variant="ghost" size="xs" onClick={props.onDismissHandoff}>
							{t("botGroups.dismissHandoff")}
						</Button>
					</div>
				</div>
			)}

			{memberIds.length > 1 && (
				<div className="mt-2.5 flex flex-wrap items-center gap-1 text-micro">
					<span className="mr-1 text-muted-foreground">{t("botGroups.perspectiveLabel")}</span>
					<button type="button" onClick={() => setPerspectiveId("all")} className={cn("rounded px-1.5 py-0.5 transition-colors", perspectiveId === "all" ? "bg-primary/15 text-foreground" : "bg-muted/60 text-muted-foreground hover:text-foreground")}>
						{t("botGroups.perspectiveAll")}
					</button>
					{memberIds.map((id) => {
						const m = agentMap.get(id);
						if (!m) return null;
						return (
							<button key={id} type="button" onClick={() => setPerspectiveId(id)} className={cn("rounded px-1.5 py-0.5 transition-colors", perspectiveId === id ? "bg-primary/15 text-foreground" : "bg-muted/60 text-muted-foreground hover:text-foreground")}>
								@{m.name}
							</button>
						);
					})}
				</div>
			)}

			<ol className="mt-3 flex flex-col gap-2">
				{visibleSteps.map((step) => {
					const idx = plan.steps.findIndex((s) => s.id === step.id);
					const owner = agentMap.get(step.ownerAgentId);
					const isReady = readyIds.has(step.id);
					const otherMembers = memberIds.filter((id) => id !== step.ownerAgentId && agentMap.has(id));
					const chosenOwner = reassignChoice[step.id] ?? otherMembers[0] ?? step.ownerAgentId;
					return (
						<li key={step.id} className={cn("rounded-lg border px-3 py-2 text-caption transition-colors", isReady ? "border-primary/50 bg-primary/5" : "border-border/60 bg-background/60")}>
							<div className="flex flex-wrap items-center gap-2">
								<StepIcon status={step.status} />
								<span className="font-medium text-foreground">
									{idx + 1}. {step.title}
								</span>
								{owner && (
									<span className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-micro text-muted-foreground">
										<AgentIcon icon={owner.icon} className="size-3 shrink-0" />
										{owner.name}
									</span>
								)}
								{step.parallel && <span className="rounded bg-accent px-1.5 py-0.5 text-micro text-accent-foreground">{t("botGroups.parallelTag")}</span>}
								{step.worktreeBranch && (
									<span className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 font-mono text-micro text-muted-foreground">
										<GitBranch className="size-3" aria-hidden="true" />
										{step.worktreeBranch}
									</span>
								)}
								{step.sessionId && (
									<button type="button" onClick={() => props.onOpenSession?.(step.projectId ?? activeProjectId, step.sessionId!)} className="inline-flex items-center gap-1 rounded bg-muted/80 px-1.5 py-0.5 font-mono text-micro text-foreground hover:bg-accent" title={step.sessionId}>
										<ExternalLink className="size-3" aria-hidden="true" />
										{t("botGroups.stepSessionBadge")}
									</button>
								)}
								{step.note && <span className="text-micro text-muted-foreground">{step.note}</span>}
								<div className="ml-auto flex items-center gap-1">
									{step.parallel && !step.worktreeBranch && (standaloneCloneOnly ? props.onBindBranch : canCreateWorktree && props.onCreateWorktree) && (
										<Button
											type="button"
											variant="ghost"
											size="xs"
											onClick={() => {
												if (editingBranchStepId === step.id) {
													setEditingBranchStepId(null);
													return;
												}
												setEditingBranchStepId(step.id);
												setBranchInput(standaloneCloneOnly ? "" : buildStepWorktreeBranch(plan.groupId, step.id));
											}}
										>
											<GitBranch className="size-3" aria-hidden="true" />
											{standaloneCloneOnly ? t("botGroups.bindBranch") : t("botGroups.createWorktree")}
										</Button>
									)}
									{isReady && (
										<Button type="button" size="xs" onClick={() => props.onRunStep(step.id, step.ownerAgentId, `[执行计划步骤 ${idx + 1}/${plan.steps.length}] ${step.title}\n请完成该步骤并给出验收结果与产出路径。`)}>
											{t("botGroups.runStep")}
										</Button>
									)}
									{step.status === "running" && (
										<>
											<Button type="button" variant="outline" size="xs" onClick={() => props.onStepStatus(step.id, "passed")}>
												{t("botGroups.markPassed")}
											</Button>
											<Button type="button" variant="ghost" size="xs" onClick={() => props.onStepStatus(step.id, "failed")}>
												{t("botGroups.markFailed")}
											</Button>
										</>
									)}
								</div>
							</div>
							{editingBranchStepId === step.id && (
								<div className="mt-2 flex flex-col gap-1.5 border-t border-border/40 pt-2">
									{standaloneCloneOnly && <p className="text-micro text-amber-600 dark:text-amber-400">{t("botGroups.standaloneCloneHint")}</p>}
									<div className="flex flex-wrap items-center gap-1.5">
										<input
											type="text"
											value={branchInput}
											onChange={(e) => setBranchInput(e.target.value)}
											placeholder={standaloneCloneOnly ? t("botGroups.bindBranchPlaceholder") : t("botGroups.createWorktreePlaceholder")}
											className="h-7 min-w-[200px] flex-1 rounded border border-border bg-background px-2 font-mono text-micro text-foreground outline-none focus:border-ring"
										/>
										<Button
											type="button"
											size="xs"
											onClick={() => {
												const cleaned = sanitizeBranchInput(branchInput, standaloneCloneOnly ? "" : buildStepWorktreeBranch(plan.groupId, step.id));
												if (!cleaned) return;
												if (standaloneCloneOnly) props.onBindBranch?.(step.id, cleaned);
												else props.onCreateWorktree?.(step.id, cleaned);
												setEditingBranchStepId(null);
											}}
										>
											{standaloneCloneOnly ? t("botGroups.bindBranchConfirm") : t("botGroups.createWorktreeConfirm")}
										</Button>
										<Button type="button" variant="ghost" size="xs" onClick={() => setEditingBranchStepId(null)}>
											{t("common.cancel")}
										</Button>
									</div>
								</div>
							)}
							{step.status === "failed" && (
								<div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-border/40 pt-2">
									<span className="text-micro text-muted-foreground">{t("botGroups.failedResolveTitle")}</span>
									<Button type="button" variant="outline" size="xs" onClick={() => props.onResolveFailed(step.id, "retry")}>
										<RotateCcw className="size-3" aria-hidden="true" />
										{t("botGroups.resolve.retry")}
									</Button>
									<Button type="button" variant="outline" size="xs" onClick={() => props.onResolveFailed(step.id, "narrow")}>
										{t("botGroups.resolve.narrow")}
									</Button>
									{otherMembers.length > 0 && (
										<span className="inline-flex items-center gap-1">
											<select value={chosenOwner} onChange={(e) => setReassignChoice((prev) => ({ ...prev, [step.id]: e.target.value }))} className="h-6 rounded border border-border bg-background px-1.5 text-micro text-foreground outline-none">
												{otherMembers.map((id) => (
													<option key={id} value={id}>
														{agentMap.get(id)?.name ?? id}
													</option>
												))}
											</select>
											<Button type="button" variant="outline" size="xs" onClick={() => props.onResolveFailed(step.id, "reassign", chosenOwner)}>
												{t("botGroups.resolve.reassign")}
											</Button>
										</span>
									)}
									<Button type="button" variant="outline" size="xs" onClick={() => props.onResolveFailed(step.id, "skip")}>
										{t("botGroups.resolve.skip")}
									</Button>
									<Button type="button" variant="outline" size="xs" onClick={() => props.onResolveFailed(step.id, "approve")}>
										{t("botGroups.resolve.approve")}
									</Button>
								</div>
							)}
						</li>
					);
				})}
			</ol>
		</div>
	);
}
