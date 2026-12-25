import { useMemo, useState } from "react";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import { MessageSquarePlus, Send, Trash2, X } from "lucide-react";
import { currentSessionIdAtom } from "../../atoms";
import { sessionDraftByIdAtom, setSessionDraftAtom } from "../../atoms/composer-atoms";
import { t } from "../../i18n";
import { writeClipboard } from "../../utils/clipboard";
import { diffReviewCommentsAtom, extractLineQuote, formatReviewCommentsPrompt, isDiffReviewCommentOutdated, MAX_REVIEW_BODY_CHARS, type DiffReviewComment, type DiffReviewSide } from "../../utils/diffReviewComments";
import { showNotice } from "../../utils/notice";
import { Button } from "../ui-shadcn/button";

export function DiffReviewDraftBar(props: { filePath: string; oldContent: string; newContent: string }) {
	const [comments, setComments] = useAtom(diffReviewCommentsAtom);
	const currentSessionId = useAtomValue(currentSessionIdAtom);
	const draftsById = useAtomValue(sessionDraftByIdAtom);
	const setSessionDraft = useSetAtom(setSessionDraftAtom);
	const [composerOpen, setComposerOpen] = useState(false);
	const [listOpen, setListOpen] = useState(false);
	const [side, setSide] = useState<DiffReviewSide>("new");
	const [startLine, setStartLine] = useState("1");
	const [endLine, setEndLine] = useState("1");
	const [body, setBody] = useState("");

	const outdatedIds = useMemo(() => {
		const set = new Set<string>();
		for (const comment of comments) {
			if (comment.filePath !== props.filePath) continue;
			if (isDiffReviewCommentOutdated(comment, props.oldContent, props.newContent)) set.add(comment.id);
		}
		return set;
	}, [comments, props.filePath, props.oldContent, props.newContent]);

	const handleAdd = () => {
		const trimmed = body.trim().slice(0, MAX_REVIEW_BODY_CHARS);
		if (!trimmed) return;
		const parsedStart = Math.max(1, Number.parseInt(startLine, 10) || 1);
		const parsedEnd = Math.max(parsedStart, Number.parseInt(endLine, 10) || parsedStart);
		const source = side === "old" ? props.oldContent : props.newContent;
		const comment: DiffReviewComment = {
			id: `rev-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
			filePath: props.filePath,
			side,
			startLine: parsedStart,
			endLine: parsedEnd,
			quote: extractLineQuote(source, parsedStart, parsedEnd),
			body: trimmed,
			createdAt: Date.now(),
		};
		setComments((prev) => [...prev, comment]);
		setBody("");
		setComposerOpen(false);
		setListOpen(true);
	};

	const handleSendAll = async () => {
		const payload = formatReviewCommentsPrompt(comments, outdatedIds);
		if (!payload) return;
		if (currentSessionId) {
			const existing = draftsById[currentSessionId] ?? "";
			const nextDraft = [existing.trim(), payload].filter(Boolean).join("\n\n");
			setSessionDraft({ sessionId: currentSessionId, value: nextDraft });
			showNotice(t("diffReview.sentToDraft", { count: comments.length }), 2500);
		} else {
			await writeClipboard(payload);
			showNotice(t("diffReview.copiedFallback", { count: comments.length }), 2500);
		}
		setComments([]);
		setListOpen(false);
	};

	return (
		<div className="shrink-0 border-t border-border/60 bg-background/95 text-caption" data-testid="diff-review-draft-bar">
			<div className="flex items-center justify-between gap-2 px-3 py-1.5">
				<div className="flex min-w-0 items-center gap-2">
					<Button variant="ghost" size="xs" className="h-6 gap-1 px-2 text-caption" onClick={() => setComposerOpen((open) => !open)}>
						<MessageSquarePlus size={13} aria-hidden="true" />
						{t("diffReview.addComment")}
					</Button>
					{comments.length > 0 ? (
						<button type="button" className="rounded bg-bg-active px-2 py-0.5 text-micro text-text-secondary hover:text-foreground" onClick={() => setListOpen((open) => !open)}>
							{t("diffReview.draftCount", { count: comments.length })}
						</button>
					) : null}
				</div>
				{comments.length > 0 ? (
					<Button variant="default" size="xs" className="h-6 gap-1 px-2 text-caption" onClick={() => void handleSendAll()}>
						<Send size={12} aria-hidden="true" />
						{t("diffReview.sendAll", { count: comments.length })}
					</Button>
				) : null}
			</div>

			{composerOpen ? (
				<div className="space-y-1.5 border-t border-border/50 px-3 py-2">
					<div className="flex flex-wrap items-center gap-2">
						<select aria-label={t("diffReview.sideLabel")} className="h-6 rounded border border-border bg-background px-1.5 text-micro" value={side} onChange={(event) => setSide(event.target.value === "old" ? "old" : "new")}>
							<option value="new">{t("diffReview.sideNew")}</option>
							<option value="old">{t("diffReview.sideOld")}</option>
						</select>
						<label className="flex items-center gap-1 text-micro text-muted-foreground">
							{t("diffReview.lineStart")}
							<input type="number" min={1} className="h-6 w-14 rounded border border-border bg-background px-1.5 text-micro text-foreground" value={startLine} onChange={(event) => setStartLine(event.target.value)} />
						</label>
						<label className="flex items-center gap-1 text-micro text-muted-foreground">
							{t("diffReview.lineEnd")}
							<input type="number" min={1} className="h-6 w-14 rounded border border-border bg-background px-1.5 text-micro text-foreground" value={endLine} onChange={(event) => setEndLine(event.target.value)} />
						</label>
						<Button variant="ghost" size="icon-xs" className="ml-auto size-6" onClick={() => setComposerOpen(false)} aria-label={t("common.close")}>
							<X size={13} aria-hidden="true" />
						</Button>
					</div>
					<textarea className="min-h-14 w-full rounded border border-border bg-background px-2 py-1 text-caption text-foreground focus:outline-none focus:ring-1 focus:ring-ring" placeholder={t("diffReview.bodyPlaceholder")} value={body} onChange={(event) => setBody(event.target.value)} />
					<div className="flex justify-end gap-1.5">
						<Button variant="ghost" size="xs" className="h-6 px-2 text-caption" onClick={() => setComposerOpen(false)}>
							{t("common.cancel")}
						</Button>
						<Button variant="secondary" size="xs" className="h-6 px-2 text-caption" disabled={!body.trim()} onClick={handleAdd}>
							{t("diffReview.saveDraft")}
						</Button>
					</div>
				</div>
			) : null}

			{listOpen && comments.length > 0 ? (
				<ul className="max-h-40 divide-y divide-border/40 overflow-y-auto border-t border-border/50">
					{comments.map((comment) => {
						const outdated = outdatedIds.has(comment.id);
						const range = comment.endLine > comment.startLine ? `${comment.startLine}-${comment.endLine}` : `${comment.startLine}`;
						return (
							<li key={comment.id} className="flex items-start gap-2 px-3 py-1.5">
								<div className="min-w-0 flex-1">
									<div className="flex items-center gap-1.5 text-micro text-muted-foreground">
										<span className="truncate font-mono">{comment.filePath}</span>
										<span className="shrink-0 tabular-nums">
											{comment.side}:{range}
										</span>
										{outdated ? <span className="shrink-0 rounded bg-warning/20 px-1 text-warning">{t("diffReview.outdated")}</span> : null}
									</div>
									<p className="mt-0.5 line-clamp-2 text-caption text-foreground">{comment.body}</p>
								</div>
								<Button variant="ghost" size="icon-xs" className="size-6 shrink-0 text-text-tertiary hover:text-destructive" aria-label={t("common.delete")} onClick={() => setComments((prev) => prev.filter((item) => item.id !== comment.id))}>
									<Trash2 size={12} aria-hidden="true" />
								</Button>
							</li>
						);
					})}
				</ul>
			) : null}
		</div>
	);
}
