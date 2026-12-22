import { Bell, Check, CheckCheck, Copy, History, Trash2, X } from "lucide-react";
import { useCallback, useState, useSyncExternalStore } from "react";
import { t } from "../../i18n";
import { cn } from "../../lib/utils";
import { writeClipboard } from "../../utils/clipboard";
import { clearInboxNotices, dismissInboxNotice, getInboxSnapshot, getInboxUnreadCount, markAllInboxNoticesRead, markInboxNoticeRead, subscribeInbox, type NotificationInboxItem } from "../../utils/notificationInboxStore";
import { Button } from "../ui-shadcn/button";
import { Popover, PopoverContent, PopoverTrigger } from "../ui-shadcn/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui-shadcn/tooltip";
import { openNoticeHistoryDialog } from "../ui-shadcn/notice-history-dialog";
import { KIND_ICON, openNoticeDetails } from "../ui-shadcn/notice-toast";

function formatInboxTime(timestamp: number): string {
	const date = new Date(timestamp);
	const now = new Date();
	const pad = (n: number) => String(n).padStart(2, "0");
	const time = `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
	const sameDay = date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate();
	return sameDay ? time : `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function NotificationInboxRow({ item, onClosePopover }: { item: NotificationInboxItem; onClosePopover: () => void }) {
	const [copied, setCopied] = useState(false);
	const { Icon, className: iconColor } = KIND_ICON[item.kind];
	const copyText = item.description ? `${item.title}\n${item.description}` : item.title;

	const handleCopy = useCallback(async () => {
		const ok = await writeClipboard(copyText);
		if (!ok) return;
		setCopied(true);
		window.setTimeout(() => setCopied(false), 1600);
	}, [copyText]);

	const hasActions = Boolean(item.actions?.action || item.actions?.cancel);
	const isLong = copyText.length > 140 || Boolean(item.description && item.description.length > 90);

	return (
		<li className={cn("group relative border-b border-border/40 px-3 py-2.5 transition-colors last:border-b-0 hover:bg-bg-hover/60", !item.read && "bg-accent-soft/25")}>
			<div className="flex items-start gap-2">
				<span className={cn("mt-0.5 shrink-0", iconColor)}>
					<Icon className="size-4" aria-hidden="true" />
				</span>
				<div className="min-w-0 flex-1">
					<div className="flex items-start justify-between gap-2">
						<button
							type="button"
							className="min-w-0 flex-1 break-words text-left text-caption font-medium leading-snug text-text-primary"
							onClick={() => {
								markInboxNoticeRead(item.id);
								if (isLong) {
									onClosePopover();
									openNoticeDetails({ title: item.title, description: item.description, kind: item.kind });
								}
							}}
						>
							{!item.read && <span className="mr-1.5 inline-block size-1.5 rounded-full bg-[var(--color-accent)] align-middle" aria-hidden="true" />}
							{item.title}
						</button>
						<div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
							<button type="button" onClick={() => void handleCopy()} aria-label={copied ? t("copy.success") : t("common.copy")} title={copied ? t("copy.success") : t("common.copy")} className="inline-flex size-5 items-center justify-center rounded text-text-tertiary hover:bg-bg-hover hover:text-text-primary">
								{copied ? <Check className="size-3 text-success" /> : <Copy className="size-3" />}
							</button>
							<button type="button" onClick={() => dismissInboxNotice(item.id)} aria-label={t("notice.centerDismiss")} title={t("notice.centerDismiss")} className="inline-flex size-5 items-center justify-center rounded text-text-tertiary hover:bg-bg-hover hover:text-text-primary">
								<X className="size-3" />
							</button>
						</div>
					</div>
					{item.description && <p className="mt-0.5 line-clamp-3 break-words text-caption leading-snug text-text-secondary">{item.description}</p>}
					<div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
						<span className="text-micro tabular-nums text-text-tertiary">{formatInboxTime(item.timestamp)}</span>
						<div className="flex flex-wrap items-center gap-1.5">
							{isLong && (
								<Button
									type="button"
									variant="ghost"
									size="xs"
									className="h-6 px-2 text-micro text-text-secondary"
									onClick={() => {
										markInboxNoticeRead(item.id);
										onClosePopover();
										openNoticeDetails({ title: item.title, description: item.description, kind: item.kind });
									}}
								>
									{t("notice.viewDetails")}
								</Button>
							)}
							{hasActions && item.actions?.cancel && (
								<Button
									type="button"
									variant="ghost"
									size="xs"
									className="h-6 px-2 text-micro"
									onClick={() => {
										markInboxNoticeRead(item.id);
										item.actions?.cancel?.onClick?.();
									}}
								>
									{item.actions.cancel.label}
								</Button>
							)}
							{hasActions && item.actions?.action && (
								<Button
									type="button"
									variant="default"
									size="xs"
									className="h-6 px-2 text-micro"
									onClick={() => {
										markInboxNoticeRead(item.id);
										onClosePopover();
										item.actions?.action?.onClick?.();
									}}
								>
									{item.actions.action.label}
								</Button>
							)}
						</div>
					</div>
				</div>
			</div>
		</li>
	);
}

/**
 * 窗口左下角「通知」中心：挂在侧栏底栏 Dock（「设置」与「问题反馈」之间），
 * 集中展示应用内新消息（会话等待确认、任务完成、警告/错误等），不再在右上角弹窗。
 */
export function NotificationCenter() {
	const [open, setOpen] = useState(false);
	const items = useSyncExternalStore(subscribeInbox, getInboxSnapshot, getInboxSnapshot);
	const unreadCount = useSyncExternalStore(subscribeInbox, getInboxUnreadCount, getInboxUnreadCount);
	const badgeLabel = unreadCount > 99 ? "99+" : String(unreadCount);

	return (
		<Popover open={open} onOpenChange={setOpen}>
			<Tooltip delayDuration={300}>
				<TooltipTrigger asChild>
					<PopoverTrigger asChild>
						<div className="relative size-full">
							<Button type="button" variant="ghost" className="size-full rounded-full text-muted-foreground hover:bg-bg-hover hover:text-foreground" aria-label={unreadCount > 0 ? t("notice.centerUnreadAria", { count: String(unreadCount) }) : t("notice.centerTitle")} data-testid="sidebar-notifications-trigger">
								<Bell className="size-4" />
							</Button>
							{unreadCount > 0 && (
								<span
									className="pointer-events-none absolute -right-0.5 -top-0.5 inline-flex min-w-4 items-center justify-center rounded-full bg-[var(--color-accent)] px-1 text-[10px] font-semibold leading-4 text-[var(--color-accent-foreground,white)] ring-2 ring-[var(--color-bg-sidebar)] tabular-nums"
									aria-hidden="true"
								>
									{badgeLabel}
								</span>
							)}
						</div>
					</PopoverTrigger>
				</TooltipTrigger>
				<TooltipContent side="right" sideOffset={6}>
					{unreadCount > 0 ? t("notice.centerUnreadBadge", { count: String(unreadCount) }) : t("notice.centerTitle")}
				</TooltipContent>
			</Tooltip>
			<PopoverContent side="right" align="end" sideOffset={10} className="flex w-96 max-w-[min(384px,calc(100vw-64px))] flex-col overflow-hidden p-0" data-testid="notification-center-popover">
				<div className="flex h-10 shrink-0 items-center justify-between border-b border-border/60 px-3">
					<div className="flex items-center gap-1.5 text-control font-medium text-text-primary">
						<Bell className="size-3.5 text-muted-foreground" aria-hidden="true" />
						<span>{t("notice.centerTitle")}</span>
						{unreadCount > 0 && <span className="rounded-full bg-accent-soft px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-text-primary">{unreadCount}</span>}
					</div>
					<div className="flex items-center gap-1">
						{unreadCount > 0 && (
							<Button type="button" variant="ghost" size="xs" className="h-6 gap-1 px-1.5 text-micro text-muted-foreground hover:text-text-primary" onClick={markAllInboxNoticesRead}>
								<CheckCheck className="size-3" />
								{t("notice.centerMarkAllRead")}
							</Button>
						)}
						{items.length > 0 && (
							<Button type="button" variant="ghost" size="xs" className="h-6 gap-1 px-1.5 text-micro text-muted-foreground hover:text-text-primary" onClick={clearInboxNotices}>
								<Trash2 className="size-3" />
								{t("notice.centerClear")}
							</Button>
						)}
					</div>
				</div>

				{/* scroll-ok: bounded —— 收件箱条数受 NOTICE_HISTORY_MAX_ENTRIES（200）封顶。 */}
				<div className="max-h-[min(460px,68vh)] min-h-0 flex-1 overflow-y-auto">
					{items.length === 0 ? (
						<div className="flex flex-col items-center gap-1.5 px-4 py-10 text-center text-muted-foreground">
							<Bell className="size-5 opacity-60" aria-hidden="true" />
							<p className="text-caption font-medium text-text-secondary">{t("notice.centerEmpty")}</p>
							<p className="text-micro">{t("notice.centerEmptyHint")}</p>
						</div>
					) : (
						<ul className="m-0 list-none p-0">
							{items.map((item) => (
								<NotificationInboxRow key={item.id} item={item} onClosePopover={() => setOpen(false)} />
							))}
						</ul>
					)}
				</div>

				<div className="flex shrink-0 items-center justify-end border-t border-border/60 px-2 py-1.5">
					<Button
						type="button"
						variant="ghost"
						size="xs"
						className="h-7 gap-1 px-2 text-caption text-muted-foreground hover:text-text-primary"
						onClick={() => {
							setOpen(false);
							openNoticeHistoryDialog();
						}}
					>
						<History className="size-3.5" aria-hidden="true" />
						{t("notice.historyOpen")}
					</Button>
				</div>
			</PopoverContent>
		</Popover>
	);
}
