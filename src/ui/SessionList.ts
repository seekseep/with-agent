import { moment, setIcon } from "obsidian";
import type { SessionInfo } from "@agentclientprotocol/sdk";
import { t } from "../i18n";

export interface SessionListOptions {
	onOpen(session: SessionInfo): void;
	onNew(): void;
}

/** Past conversations of the current agent in this vault. */
export class SessionList {
	readonly el: HTMLElement;
	private readonly listEl: HTMLElement;

	constructor(parent: HTMLElement, private readonly options: SessionListOptions) {
		this.el = parent.createDiv({ cls: "with-agent-sessions" });
		const newRow = this.el.createDiv({ cls: "with-agent-session is-new" });
		setIcon(newRow.createSpan({ cls: "with-agent-session-icon" }), "square-pen");
		newRow.createSpan({ cls: "with-agent-session-title", text: t("newChat") });
		newRow.addEventListener("click", () => options.onNew());
		this.listEl = this.el.createDiv({ cls: "with-agent-session-list" });
	}

	showLoading(): void {
		this.listEl.empty();
		const working = this.listEl.createDiv({ cls: "with-agent-working" });
		for (let i = 0; i < 3; i++) working.createSpan({ cls: "with-agent-dot" });
	}

	showMessage(text: string, isError = false): void {
		this.listEl.empty();
		this.listEl.createDiv({ cls: isError ? "with-agent-error" : "with-agent-note", text });
	}

	render(sessions: SessionInfo[], currentId: string | null): void {
		this.listEl.empty();
		if (sessions.length === 0) {
			this.showMessage(t("noConversations"));
			return;
		}
		for (const session of sessions) {
			const row = this.listEl.createDiv({ cls: "with-agent-session" });
			row.toggleClass("is-active", session.sessionId === currentId);
			row.createSpan({
				cls: "with-agent-session-title",
				text: session.title?.trim() || t("untitled"),
			});
			if (session.updatedAt) {
				row.createSpan({
					cls: "with-agent-session-time",
					text: moment(session.updatedAt).fromNow(),
				});
			}
			row.addEventListener("click", () => this.options.onOpen(session));
		}
	}
}
