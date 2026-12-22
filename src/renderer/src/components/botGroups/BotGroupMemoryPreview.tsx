import { useEffect, useState } from "react";
import type { Project } from "../../../../shared/types";
import type { BotGroupPlan } from "../../../../shared/types/botGroups";
import { t } from "../../i18n";
import { upsertManagedProjectMemory, type ProjectMemoryEntry } from "../../utils/projectMemoryBlock";
import { showNotice } from "../../utils/notice";
import { Button } from "../ui-shadcn/button";

export function BotGroupMemoryPreview(props: { plan: BotGroupPlan; project: Project; onClose: () => void }) {
	const { plan, project, onClose } = props;
	const [currentContent, setCurrentContent] = useState<string>("");
	const [loading, setLoading] = useState(true);
	const [saving, setSaving] = useState(false);

	const entries: ProjectMemoryEntry[] = plan.steps
		.filter((s) => s.status === "passed" || s.note)
		.map((s) => ({
			title: s.title,
			detail: s.note ? s.note : t("botGroups.memoryStepDone", { status: t(`botGroups.planStatus.${plan.status}`) }),
		}));
	const target = { projectId: project.id, relativePath: "AGENTS.md" };
	const scope = { projectId: project.id };
	const nextContent = upsertManagedProjectMemory(currentContent, entries);

	useEffect(() => {
		let cancelled = false;
		setLoading(true);
		window.piDesktop.files
			.readContent(target, 512_000, scope)
			.then((content) => {
				if (!cancelled) setCurrentContent(content);
			})
			.catch(() => {
				if (!cancelled) setCurrentContent("");
			})
			.finally(() => {
				if (!cancelled) setLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, [project.id]);

	const handleConfirmWrite = async () => {
		if (entries.length === 0) {
			showNotice(t("botGroups.memoryEmpty"), 2500, "warning");
			return;
		}
		setSaving(true);
		try {
			await window.piDesktop.files.writeContent(target, nextContent, scope);
			showNotice(t("botGroups.memorySaved", { count: entries.length }), 2500);
			onClose();
		} catch (error) {
			showNotice(t("botGroups.memorySaveFailed", { error: error instanceof Error ? error.message : String(error) }), 4000, "error");
		} finally {
			setSaving(false);
		}
	};

	return (
		<div className="mt-2 flex flex-col gap-2 rounded-lg border border-border/60 bg-background/80 p-3">
			<div className="flex items-center justify-between gap-2">
				<span className="text-caption font-medium text-foreground">{t("botGroups.memoryPreviewTitle")}</span>
				<span className="text-micro text-muted-foreground">{entries.length}</span>
			</div>
			{/* scroll-ok: text —— 单一文本块（pre），预览即将写入的记忆文件内容。 */}
			{loading ? <div className="py-3 text-micro text-muted-foreground">{t("botGroups.memoryLoading")}</div> : <pre className="max-h-48 overflow-auto rounded-md border border-border/50 bg-muted/30 p-2 font-mono text-micro whitespace-pre-wrap text-foreground/90">{nextContent}</pre>}
			<div className="flex items-center justify-end gap-1.5">
				<Button type="button" variant="ghost" size="xs" onClick={onClose} disabled={saving}>
					{t("common.cancel")}
				</Button>
				<Button type="button" size="xs" onClick={() => void handleConfirmWrite()} loading={saving} disabled={loading || entries.length === 0}>
					{t("botGroups.memoryConfirmWrite")}
				</Button>
			</div>
		</div>
	);
}
