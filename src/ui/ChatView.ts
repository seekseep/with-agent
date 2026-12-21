import {
	ButtonComponent,
	FileSystemAdapter,
	ItemView,
	MarkdownRenderer,
	TextAreaComponent,
	WorkspaceLeaf,
	setIcon,
} from "obsidian";
import type * as acp from "@agentclientprotocol/sdk";
import { AgentClient } from "../acp/client";
import { CLAUDE_AGENT } from "../acp/agents";
import { askPermission } from "./PermissionModal";
import type WithClaudePlugin from "../main";

export const CHAT_VIEW_TYPE = "with-claude-chat";

const TOOL_ICONS: Record<string, string> = {
	read: "file-text",
	edit: "pencil",
	delete: "trash-2",
	move: "folder-input",
	search: "search",
	execute: "square-chevron-right",
	think: "brain",
	fetch: "globe",
	switch_mode: "toggle-right",
	other: "wrench",
};

const STATUS_ICONS: Record<string, string> = {
	pending: "circle-dashed",
	in_progress: "loader",
	completed: "check",
	failed: "x",
};

interface ToolRow {
	el: HTMLElement;
	iconEl: HTMLElement;
	titleEl: HTMLElement;
	statusEl: HTMLElement;
}

export class ChatView extends ItemView {
	private client: AgentClient | null = null;
	private starting: Promise<void> | null = null;
	private busy = false;

	private messagesEl!: HTMLElement;
	private input!: TextAreaComponent;
	private sendButton!: ButtonComponent;
	private stopButton!: ButtonComponent;

	/** Text of the agent's current reply block, re-rendered as it streams in. */
	private replyEl: HTMLElement | null = null;
	private replyText = "";
	private renderTimer: number | null = null;
	private tools = new Map<string, ToolRow>();

	constructor(
		leaf: WorkspaceLeaf,
		private readonly plugin: WithClaudePlugin,
	) {
		super(leaf);
	}

	getViewType(): string {
		return CHAT_VIEW_TYPE;
	}

	getDisplayText(): string {
		return "with Claude";
	}

	getIcon(): string {
		return "message-circle";
	}

	async onOpen(): Promise<void> {
		this.addAction("square-pen", "New chat", () => void this.newChat());

		const root = this.contentEl;
		root.empty();
		root.addClass("with-claude-view");

		this.messagesEl = root.createDiv({ cls: "with-claude-messages" });

		const composer = root.createDiv({ cls: "with-claude-composer" });
		this.input = new TextAreaComponent(composer).setPlaceholder("Message Claude");
		this.input.inputEl.addClass("with-claude-input");
		this.input.inputEl.rows = 3;
		this.input.inputEl.addEventListener("keydown", (evt) => {
			if (evt.key === "Enter" && !evt.shiftKey && !evt.isComposing) {
				evt.preventDefault();
				void this.send();
			}
		});

		const buttons = composer.createDiv({ cls: "with-claude-buttons" });
		this.stopButton = new ButtonComponent(buttons)
			.setIcon("square")
			.setTooltip("Stop")
			.onClick(() => void this.client?.cancel());
		this.sendButton = new ButtonComponent(buttons)
			.setIcon("arrow-up")
			.setTooltip("Send")
			.setCta()
			.onClick(() => void this.send());
		this.setBusy(false);
	}

	async onClose(): Promise<void> {
		this.client?.stop();
		this.client = null;
		if (this.renderTimer !== null) window.clearTimeout(this.renderTimer);
	}

	private vaultPath(): string {
		const adapter = this.app.vault.adapter;
		if (adapter instanceof FileSystemAdapter) return adapter.getBasePath();
		throw new Error("with Claude needs a vault on the local disk.");
	}

	private ensureClient(): Promise<void> {
		if (this.client?.running) return Promise.resolve();
		if (this.starting) return this.starting;

		const client = new AgentClient(CLAUDE_AGENT, this.plugin.settings, this.vaultPath(), {
			onUpdate: (update) => this.onUpdate(update),
			onPermission: (request) => askPermission(this.app, request),
			onExit: (message) => {
				if (this.client === client) this.client = null;
				if (message) this.showError(message);
				this.setBusy(false);
			},
		});
		this.client = client;
		this.starting = client.start().finally(() => {
			this.starting = null;
		});
		return this.starting;
	}

	private async send(): Promise<void> {
		const text = this.input.getValue().trim();
		if (!text || this.busy) return;
		this.input.setValue("");
		this.addUserMessage(text);
		this.setBusy(true);
		const loading = this.messagesEl.createDiv({ cls: "with-claude-loading" });
		setIcon(loading, "loader");
		this.scrollToBottom();
		try {
			await this.ensureClient();
			loading.remove();
			const client = this.client;
			if (!client) return;
			const stopReason = await client.prompt(text);
			this.flushReply();
			if (stopReason === "cancelled") this.addNote("Stopped");
			else if (stopReason === "refusal") this.addNote("Claude declined to continue");
			else if (stopReason === "max_tokens" || stopReason === "max_turn_requests") {
				this.addNote("Stopped: limit reached");
			}
		} catch (err) {
			loading.remove();
			this.showError(describeError(err));
		} finally {
			this.endReply();
			this.setBusy(false);
		}
	}

	private async newChat(): Promise<void> {
		if (this.busy) await this.client?.cancel();
		this.messagesEl.empty();
		this.endReply();
		this.tools.clear();
		if (this.client?.running) {
			try {
				await this.client.newSession();
			} catch (err) {
				this.showError(err instanceof Error ? err.message : String(err));
			}
		}
		this.input.inputEl.focus();
	}

	private onUpdate(update: acp.SessionUpdate): void {
		switch (update.sessionUpdate) {
			case "agent_message_chunk":
				if (update.content.type === "text") this.appendReply(update.content.text);
				break;
			case "tool_call":
				this.endReply();
				this.upsertTool(update.toolCallId, update.title, update.kind, update.status);
				break;
			case "tool_call_update":
				this.upsertTool(update.toolCallId, update.title, update.kind, update.status);
				break;
			default:
				break;
		}
	}

	private addUserMessage(text: string): void {
		const el = this.messagesEl.createDiv({ cls: "with-claude-message with-claude-user" });
		el.setText(text);
	}

	private appendReply(text: string): void {
		if (!this.replyEl) {
			this.replyEl = this.messagesEl.createDiv({
				cls: "with-claude-message with-claude-agent markdown-rendered",
			});
			this.replyText = "";
		}
		this.replyText += text;
		if (this.renderTimer === null) {
			this.renderTimer = window.setTimeout(() => this.flushReply(), 80);
		}
	}

	private flushReply(): void {
		if (this.renderTimer !== null) {
			window.clearTimeout(this.renderTimer);
			this.renderTimer = null;
		}
		const el = this.replyEl;
		if (!el) return;
		el.empty();
		void MarkdownRenderer.render(this.app, this.replyText, el, "", this);
		this.scrollToBottom();
	}

	private endReply(): void {
		this.flushReply();
		this.replyEl = null;
		this.replyText = "";
	}

	private upsertTool(
		id: string,
		title: string | null | undefined,
		kind: acp.ToolKind | null | undefined,
		status: acp.ToolCallStatus | null | undefined,
	): void {
		let row = this.tools.get(id);
		if (!row) {
			const el = this.messagesEl.createDiv({ cls: "with-claude-tool" });
			row = {
				el,
				iconEl: el.createSpan({ cls: "with-claude-tool-icon" }),
				titleEl: el.createSpan({ cls: "with-claude-tool-title" }),
				statusEl: el.createSpan({ cls: "with-claude-tool-status" }),
			};
			setIcon(row.iconEl, TOOL_ICONS[kind ?? "other"] ?? "wrench");
			this.tools.set(id, row);
		}
		if (kind) setIcon(row.iconEl, TOOL_ICONS[kind] ?? "wrench");
		if (title) row.titleEl.setText(title);
		if (status) {
			setIcon(row.statusEl, STATUS_ICONS[status] ?? "circle");
			row.el.dataset.status = status;
		}
		this.scrollToBottom();
	}

	private addNote(text: string): void {
		this.messagesEl.createDiv({ cls: "with-claude-note", text });
		this.scrollToBottom();
	}

	private showError(message: string): void {
		this.endReply();
		const el = this.messagesEl.createDiv({ cls: "with-claude-error" });
		el.createEl("pre", { text: message });
		this.scrollToBottom();
	}

	private setBusy(busy: boolean): void {
		this.busy = busy;
		this.sendButton.setDisabled(busy);
		this.stopButton.setDisabled(!busy);
		this.stopButton.buttonEl.toggleClass("with-claude-hidden", !busy);
		this.sendButton.buttonEl.toggleClass("with-claude-hidden", busy);
	}

	private scrollToBottom(): void {
		this.messagesEl.scrollTop = this.messagesEl.scrollHeight;
	}
}

function describeError(err: unknown): string {
	const message = err instanceof Error ? err.message : String(err);
	if (/auth/i.test(message)) {
		return `${message}\nSign in to Claude Code once (run "claude" and log in), then send again.`;
	}
	return message;
}
