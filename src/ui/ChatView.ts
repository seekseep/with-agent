import { ButtonComponent, ExtraButtonComponent, FileSystemAdapter, ItemView, WorkspaceLeaf } from "obsidian";
import type * as acp from "@agentclientprotocol/sdk";
import { join } from "path";
import { pathToFileURL } from "url";
import { AgentClient, AuthRequiredError } from "../acp/client";
import { AGENTS, getAgent, type AgentDefinition } from "../acp/agents";
import { askPermission } from "./PermissionModal";
import { Composer, type Draft } from "./Composer";
import { Transcript } from "./Transcript";
import { SessionList } from "./SessionList";
import type WithAgentPlugin from "../main";
import { t } from "../i18n";

export const CHAT_VIEW_TYPE = "with-agent-chat";

export class ChatView extends ItemView {
	private client: AgentClient | null = null;
	private starting: Promise<void> | null = null;
	private busy = false;
	private agent: AgentDefinition;
	/** Messages sent while the agent was working; sent in order when it is free. */
	private queue: Draft[] = [];

	private transcript!: Transcript;
	private sessions!: SessionList;
	private bottomEl!: HTMLElement;
	private showingList = false;
	private titleEl!: HTMLElement;
	private listButton!: ExtraButtonComponent;
	private queueEl!: HTMLElement;
	private composer!: Composer;

	constructor(
		leaf: WorkspaceLeaf,
		private readonly plugin: WithAgentPlugin,
	) {
		super(leaf);
		this.agent = getAgent(plugin.settings.agentId);
	}

	getViewType(): string {
		return CHAT_VIEW_TYPE;
	}

	getDisplayText(): string {
		return "with Agent";
	}

	getIcon(): string {
		return "message-circle";
	}

	async onOpen(): Promise<void> {

		const root = this.contentEl;
		root.empty();
		root.addClass("with-agent-view");

		// Obsidian hides a view's own header actions in the sidebars, so the view carries its own bar.
		const header = root.createDiv({ cls: "with-agent-header" });
		this.titleEl = header.createDiv({ cls: "with-agent-header-title", text: t("newChat") });
		const actions = header.createDiv({ cls: "with-agent-header-actions" });
		this.listButton = new ExtraButtonComponent(actions)
			.setIcon("history")
			.setTooltip(t("conversations"))
			.onClick(() => void this.toggleList());
		new ExtraButtonComponent(actions)
			.setIcon("square-pen")
			.setTooltip(t("newChat"))
			.onClick(() => void this.newChat());

		this.sessions = new SessionList(root, {
			onOpen: (session) => {
				this.titleEl.setText(session.title?.trim() || t("untitled"));
				void this.openSession(session.sessionId);
			},
			onNew: () => void this.newChat(),
		});
		this.transcript = new Transcript(root, this.app, this);
		const bottom = root.createDiv({ cls: "with-agent-bottom" });
		this.bottomEl = bottom;
		this.queueEl = bottom.createDiv({ cls: "with-agent-queue" });
		this.composer = new Composer(bottom, {
			agents: AGENTS.map((a) => ({ id: a.id, name: a.name })),
			agentId: this.agent.id,
			onSubmit: (draft) => this.submit(draft),
			onStop: () => void this.stop(),
			onAgentChange: (id) => void this.switchAgent(id),
			onConfigChange: (id, value) => void this.setConfig(id, value),
			app: this.app,
		});
		this.renderQueue();
		this.setBusy(false);
		this.showChat();
		const followNote = () => this.composer.setCurrentNote(this.app.workspace.getActiveFile());
		this.registerEvent(this.app.workspace.on("file-open", followNote));
		this.registerEvent(this.app.workspace.on("active-leaf-change", followNote));
		followNote();
		void this.warmUp();
	}

	/** Starts the agent right away so its model, settings and commands are there before the first message. */
	private async warmUp(): Promise<void> {
		try {
			await this.ensureClient();
		} catch (err) {
			if (err instanceof AuthRequiredError && err.methods.length > 0) this.showSignIn(err, null);
			else this.transcript.addError(this.describeError(err));
		}
	}

	private async setConfig(configId: string, value: string): Promise<void> {
		try {
			await this.ensureClient();
			await this.client?.setConfigOption(configId, value);
		} catch (err) {
			this.transcript.addError(this.describeError(err));
			if (this.client) this.composer.setConfigOptions(this.client.configOptions);
		}
	}

	private showChat(): void {
		this.showingList = false;
		this.listButton.extraSettingsEl.removeClass("is-active");
		this.sessions.el.addClass("with-agent-hidden");
		this.transcript.el.removeClass("with-agent-hidden");
		this.bottomEl.removeClass("with-agent-hidden");
	}

	private async toggleList(): Promise<void> {
		if (this.showingList) this.showChat();
		else await this.showList();
	}

	private async showList(): Promise<void> {
		this.showingList = true;
		this.listButton.extraSettingsEl.addClass("is-active");
		this.sessions.el.removeClass("with-agent-hidden");
		this.transcript.el.addClass("with-agent-hidden");
		this.bottomEl.addClass("with-agent-hidden");
		this.sessions.showLoading();
		try {
			await this.ensureConnected();
			const client = this.client;
			if (!client) return;
			if (!client.canListSessions) {
				this.sessions.showMessage(t("cannotList", { agent: this.agent.name }));
				return;
			}
			this.sessions.render(await client.listSessions(), client.currentSessionId);
		} catch (err) {
			if (this.showingList) this.sessions.showMessage(this.describeError(err), true);
		}
	}

	private async openSession(sessionId: string): Promise<void> {
		const client = this.client;
		if (!client) return;
		if (sessionId === client.currentSessionId) {
			this.showChat();
			return;
		}
		if (this.busy) await client.cancel();
		this.queue = [];
		this.renderQueue();
		this.transcript.clear();
		this.showChat();
		this.composer.setAgentLocked(true);
		this.setBusy(true);
		this.transcript.startTurn(t("working", { agent: this.agent.name }));
		try {
			const { replayed } = await client.loadSession(sessionId);
			this.transcript.endTurn();
			if (!replayed) this.transcript.addNote(t("continuing"));
		} catch (err) {
			this.transcript.endTurn();
			this.transcript.addError(this.describeError(err));
		} finally {
			this.setBusy(false);
		}
	}

	/** Starts the agent without opening a session, or with one if that is all it can do. */
	private async ensureConnected(): Promise<void> {
		if (this.client?.running && !this.starting) return;
		try {
			await this.ensureClient();
		} catch (err) {
			// Listing works without a session, for example before signing in.
			if (!(err instanceof AuthRequiredError) || !this.client?.running) throw err;
		}
	}

	async onClose(): Promise<void> {
		this.client?.stop();
		this.client = null;
		this.transcript.endTurn();
	}

	private vaultPath(): string {
		const adapter = this.app.vault.adapter;
		if (adapter instanceof FileSystemAdapter) return adapter.getBasePath();
		throw new Error(t("needsLocalVault"));
	}

	private ensureClient(): Promise<void> {
		if (this.starting) return this.starting;
		if (this.client?.running) {
			return this.client.hasSession ? Promise.resolve() : this.client.newSession();
		}

		const client = new AgentClient(this.agent, this.plugin.settings, this.vaultPath(), {
			onUpdate: (update) => {
				if (this.client !== client) return;
				if (update.sessionUpdate === "available_commands_update") {
					this.composer.setCommands(update.availableCommands);
				} else {
					this.transcript.onUpdate(update);
				}
			},
			onConfig: (options) => {
				if (this.client === client) this.composer.setConfigOptions(options);
			},
			onPermission: (request) => askPermission(this.app, request),
			onExit: (message) => {
				if (this.client !== client) return;
				this.client = null;
				if (message) this.transcript.addError(message);
				this.setBusy(false);
			},
		});
		this.client = client;
		this.starting = client.start().finally(() => {
			this.starting = null;
		});
		return this.starting;
	}

	private submit(draft: Draft): void {
		if (this.busy) {
			this.queue.push(draft);
			this.renderQueue();
			return;
		}
		void this.run(draft);
	}

	private async run(draft: Draft, echo = true): Promise<void> {
		if (echo) this.transcript.addUser(draft.text, draft.attachments);
		this.composer.setAgentLocked(true);
		const firstLine = draft.text.trim().split("\n")[0];
		if (firstLine && this.titleEl.getText() === t("newChat")) this.titleEl.setText(firstLine);
		this.setBusy(true);
		this.transcript.startTurn(t("working", { agent: this.agent.name }));
		let ok = false;
		try {
			await this.ensureClient();
			const client = this.client;
			if (!client) return;
			const stopReason = await client.prompt(await this.toPrompt(draft, client));
			ok = stopReason !== "cancelled";
			this.transcript.endTurn();
			if (stopReason === "cancelled") this.transcript.addNote(t("stopped"));
			else if (stopReason === "refusal") this.transcript.addNote(t("declined", { agent: this.agent.name }));
			else if (stopReason === "max_tokens" || stopReason === "max_turn_requests") {
				this.transcript.addNote(t("limitReached"));
			}
		} catch (err) {
			this.transcript.endTurn();
			if (err instanceof AuthRequiredError && err.methods.length > 0) this.showSignIn(err, draft);
			else this.transcript.addError(this.describeError(err));
		} finally {
			this.transcript.endTurn();
			this.setBusy(false);
		}
		// After a stop or an error the queue waits, so nothing is sent that the user did not mean to.
		if (ok) this.sendNextQueued();
	}

	private sendNextQueued(): void {
		const next = this.queue.shift();
		this.renderQueue();
		if (next) void this.run(next);
	}

	private async toPrompt(draft: Draft, client: AgentClient): Promise<acp.ContentBlock[]> {
		const blocks: acp.ContentBlock[] = [];
		if (draft.text) blocks.push({ type: "text", text: draft.text });
		const base = this.vaultPath();
		for (const attachment of draft.attachments) {
			if (attachment.kind === "note") {
				const uri = pathToFileURL(join(base, attachment.file.path)).href;
				if (client.promptCapabilities.embeddedContext && !attachment.current) {
					// The note's text goes with the message, so the agent does not have to read the file.
					const text = await this.app.vault.cachedRead(attachment.file);
					blocks.push({ type: "resource", resource: { uri, text, mimeType: "text/markdown" } });
				} else {
					blocks.push({ type: "resource_link", name: attachment.file.name, uri, mimeType: "text/markdown" });
				}
			} else if (client.promptCapabilities.image) {
				blocks.push({ type: "image", data: attachment.data, mimeType: attachment.mimeType });
			} else {
				this.transcript.addNote(t("noImages", { agent: this.agent.name, name: attachment.name }));
			}
		}
		if (blocks.length === 0) blocks.push({ type: "text", text: "" });
		return blocks;
	}

	private renderQueue(): void {
		this.queueEl.empty();
		this.queueEl.toggleClass("with-agent-hidden", this.queue.length === 0);
		this.queue.forEach((draft, index) => {
			const row = this.queueEl.createDiv({ cls: "with-agent-queued" });
			const label =
				draft.text ||
				draft.attachments.map((a) => (a.kind === "image" ? a.name : a.file.basename)).join(", ");
			row.createSpan({ cls: "with-agent-queued-text", text: label });
			new ExtraButtonComponent(row)
				.setIcon("pencil")
				.setTooltip(t("edit"))
				.onClick(() => {
					this.queue.splice(index, 1);
					this.renderQueue();
					this.composer.restore(draft);
				});
			new ExtraButtonComponent(row)
				.setIcon("x")
				.setTooltip(t("remove"))
				.onClick(() => {
					this.queue.splice(index, 1);
					this.renderQueue();
				});
		});
		// With the agent free and messages waiting (after a stop or an error), offer to go on.
		if (!this.busy && this.queue.length > 0) {
			const resume = this.queueEl.createDiv({ cls: "with-agent-queue-resume" });
			new ButtonComponent(resume).setButtonText(t("sendNext")).onClick(() => this.sendNextQueued());
		}
	}

	private async stop(): Promise<void> {
		await this.client?.cancel();
	}

	/** Sign-in buttons for the agent's own login methods, such as a browser login. */
	private showSignIn(err: AuthRequiredError, draft: Draft | null): void {
		const box = this.transcript.addBlock("with-agent-signin");
		box.createDiv({ cls: "with-agent-note", text: err.message });
		const buttons = box.createDiv({ cls: "with-agent-signin-buttons" });
		for (const method of err.methods) {
			new ButtonComponent(buttons).setButtonText(method.name).onClick(async () => {
				const client = this.client;
				if (!client) return;
				box.remove();
				this.setBusy(true);
				this.transcript.startTurn(t("working", { agent: this.agent.name }));
				try {
					await client.authenticate(method.id);
				} catch (e) {
					this.transcript.endTurn();
					this.transcript.addError(this.describeError(e));
					this.setBusy(false);
					return;
				}
				this.transcript.endTurn();
				this.setBusy(false);
				if (draft) void this.run(draft, false);
			});
		}
	}

	private async switchAgent(id: string): Promise<void> {
		if (id === this.agent.id) return;
		this.client?.stop();
		this.client = null;
		this.starting = null;
		this.agent = getAgent(id);
		this.plugin.settings.agentId = this.agent.id;
		await this.plugin.saveSettings();
		this.queue = [];
		this.transcript.clear();
		this.composer.setCommands([]);
		this.composer.setConfigOptions([]);
		this.setBusy(false);
		if (this.showingList) void this.showList();
		else void this.warmUp();
	}

	private describeError(err: unknown): string {
		const message = err instanceof Error ? err.message : String(err);
		if (err instanceof AuthRequiredError) {
			return this.agent.id === "claude"
				? `${message}\n${t("signInClaude")}`
				: `${message}\n${t("signInOther", { agent: this.agent.name })}`;
		}
		return message;
	}

	private async newChat(): Promise<void> {
		this.showChat();
		if (this.busy) await this.client?.cancel();
		this.queue = [];
		this.renderQueue();
		this.transcript.clear();
		this.titleEl.setText(t("newChat"));
		this.composer.setAgentLocked(false);
		if (this.client?.running) {
			try {
				await this.client.newSession();
			} catch (err) {
				this.transcript.addError(this.describeError(err));
			}
		}
		this.composer.focus();
	}

	private setBusy(busy: boolean): void {
		this.busy = busy;
		this.composer.setBusy(busy);
		this.renderQueue();
	}
}
