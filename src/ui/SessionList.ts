import { App, ButtonComponent, ExtraButtonComponent, Modal, SearchComponent, setIcon } from "obsidian";
import type { SessionInfo } from "@agentclientprotocol/sdk";
import { isJapanese, t } from "../i18n";
import { Picker } from "./Picker";

export interface SessionListOptions {
	app: App;
	onOpen(session: SessionInfo): void;
	onNew(): void;
	isArchived(sessionId: string): boolean;
	setArchived(sessionId: string, archived: boolean): void;
	/** Deletes the conversation in the agent. Missing when the agent cannot. */
	onDelete?: (session: SessionInfo) => Promise<void>;
}

type Filter = "active" | "archived" | "all";

/** Past conversations of the current agent in this vault, with search, a filter, archive and delete. */
export class SessionList {
	readonly el: HTMLElement;
	private readonly listEl: HTMLElement;
	private sessions: SessionInfo[] = [];
	private currentId: string | null = null;
	private query = "";
	private filter: Filter = "active";
	private canDelete = false;

	constructor(parent: HTMLElement, private readonly options: SessionListOptions) {
		this.el = parent.createDiv({ cls: "with-agent-sessions" });
		const newRow = this.el.createDiv({ cls: "with-agent-session is-new" });
		setIcon(newRow.createSpan({ cls: "with-agent-session-icon" }), "square-pen");
		newRow.createSpan({ cls: "with-agent-session-title", text: t("newChat") });
		newRow.addEventListener("click", () => options.onNew());

		const tools = this.el.createDiv({ cls: "with-agent-session-tools" });
		const search = new SearchComponent(tools).setPlaceholder(t("searchConversations"));
		search.onChange((value) => {
			this.query = value.trim().toLowerCase();
			this.renderRows();
		});
		new Picker(tools, t("filter"), (value) => {
			this.filter = value as Filter;
			this.renderRows();
		}).setChoices(
			[
				{ value: "active", name: t("filterActive") },
				{ value: "archived", name: t("filterArchived") },
				{ value: "all", name: t("filterAll") },
			],
			this.filter,
		);
		this.listEl = this.el.createDiv({ cls: "with-agent-session-list" });
	}

	showLoading(): void {
		this.listEl.empty();
		const working = this.listEl.createDiv({ cls: "with-agent-working" });
		const dots = working.createSpan({ cls: "with-agent-dots" });
		for (let i = 0; i < 3; i++) dots.createSpan({ cls: "with-agent-dot" });
	}

	showMessage(text: string, isError = false): void {
		this.listEl.empty();
		this.listEl.createDiv({ cls: isError ? "with-agent-error" : "with-agent-note", text });
	}

	render(sessions: SessionInfo[], currentId: string | null, canDelete: boolean): void {
		this.sessions = sessions;
		this.currentId = currentId;
		this.canDelete = canDelete && !!this.options.onDelete;
		this.renderRows();
	}

	private visible(): SessionInfo[] {
		return this.sessions.filter((session) => {
			const archived = this.options.isArchived(session.sessionId);
			if (this.filter === "active" && archived) return false;
			if (this.filter === "archived" && !archived) return false;
			return !this.query || (session.title ?? "").toLowerCase().includes(this.query);
		});
	}

	private renderRows(): void {
		this.listEl.empty();
		const sessions = this.visible();
		if (sessions.length === 0) {
			this.showMessage(this.sessions.length === 0 ? t("noConversations") : t("noMatchingConversations"));
			return;
		}
		for (const session of sessions) this.renderRow(session);
	}

	private renderRow(session: SessionInfo): void {
		const archived = this.options.isArchived(session.sessionId);
		const row = this.listEl.createDiv({ cls: "with-agent-session" });
		row.toggleClass("is-active", session.sessionId === this.currentId);
		row.toggleClass("is-archived", archived);
		row.createSpan({ cls: "with-agent-session-title", text: session.title?.trim() || t("untitled") });
		if (session.updatedAt) {
			row.createSpan({ cls: "with-agent-session-time", text: timeAgo(session.updatedAt) });
		}
		const actions = row.createDiv({ cls: "with-agent-session-actions" });
		const stop = (button: ExtraButtonComponent) =>
			button.extraSettingsEl.addEventListener("click", (evt) => evt.stopPropagation());
		const archive = new ExtraButtonComponent(actions)
			.setIcon(archived ? "archive-restore" : "archive")
			.setTooltip(archived ? t("unarchive") : t("archive"))
			.onClick(() => {
				this.options.setArchived(session.sessionId, !archived);
				this.renderRows();
			});
		stop(archive);
		if (this.canDelete) {
			const remove = new ExtraButtonComponent(actions)
				.setIcon("trash-2")
				.setTooltip(t("delete"))
				.onClick(() => this.confirmDelete(session));
			stop(remove);
		}
		row.addEventListener("click", () => this.options.onOpen(session));
	}

	private confirmDelete(session: SessionInfo): void {
		new ConfirmDeleteModal(this.options.app, session.title?.trim() || t("untitled"), async () => {
			await this.options.onDelete?.(session);
			this.sessions = this.sessions.filter((s) => s.sessionId !== session.sessionId);
			this.renderRows();
		}).open();
	}
}

/** Deleting cannot be undone, so it is asked once more. */
class ConfirmDeleteModal extends Modal {
	constructor(
		app: App,
		private readonly title: string,
		private readonly onConfirm: () => Promise<void>,
	) {
		super(app);
	}

	onOpen(): void {
		this.setTitle(t("deleteConversationTitle"));
		this.contentEl.createEl("p", { text: t("deleteConversationBody", { title: this.title }) });
		const problem = this.contentEl.createDiv({ cls: "with-agent-error" });
		const buttons = this.contentEl.createDiv({ cls: "modal-button-container" });
		new ButtonComponent(buttons).setButtonText(t("cancel")).onClick(() => this.close());
		const remove = new ButtonComponent(buttons).setButtonText(t("delete")).setDestructive();
		remove.onClick(async () => {
			try {
				await this.onConfirm();
				this.close();
			} catch (err) {
				problem.setText(err instanceof Error ? err.message : String(err));
			}
		});
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
	["year", 365 * 24 * 3600],
	["month", 30 * 24 * 3600],
	["week", 7 * 24 * 3600],
	["day", 24 * 3600],
	["hour", 3600],
	["minute", 60],
];

/** "3 hours ago" in Obsidian's language. */
function timeAgo(when: string): string {
	const time = Date.parse(when);
	if (Number.isNaN(time)) return "";
	const seconds = Math.round((time - Date.now()) / 1000);
	const format = new Intl.RelativeTimeFormat(isJapanese() ? "ja" : "en", { numeric: "auto" });
	for (const [unit, size] of UNITS) {
		if (Math.abs(seconds) >= size) return format.format(Math.round(seconds / size), unit);
	}
	return format.format(0, "minute");
}
