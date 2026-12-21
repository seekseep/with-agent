import { ButtonComponent, ExtraButtonComponent, FileSystemAdapter, ItemView, Notice, WorkspaceLeaf } from "obsidian";
import type * as acp from "@agentclientprotocol/sdk";
import { join } from "path";
import { pathToFileURL } from "url";
import { AgentClient, AuthRequiredError, type SignInMethod } from "../acp/client";
import { AGENTS, getAgent, type AgentDefinition } from "../acp/agents";
import { askPermission } from "./PermissionModal";
import { Composer, type Draft } from "./Composer";
import { closePopup } from "./Popup";
import { Transcript } from "./Transcript";
import { SessionList } from "./SessionList";
import { SignInCard } from "./SignInCard";
import type WithAgentPlugin from "../main";
import { t } from "../i18n";
import { HealthCard, type HealthAction } from "./HealthCard";
import {
	MIN_NODE_MAJOR,
	checkPrerequisite,
	prerequisitesOf,
	type PrerequisiteId,
	type PrerequisiteResult,
	PROGRAM_OF,
} from "../acp/health";

const PREREQUISITE_LABELS = { node: "healthNode", claude: "healthClaude", cursor: "healthCursor" } as const;

function prerequisiteLabel(id: PrerequisiteId): string {
	const program = PROGRAM_OF[id];
	if (program) return program.name;
	return t(PREREQUISITE_LABELS[id as keyof typeof PREREQUISITE_LABELS]);
}

const INSTALL_URLS: Partial<Record<PrerequisiteId, string>> = {
	node: "https://nodejs.org/",
	claude: "https://code.claude.com/docs/en/setup",
	cursor: "https://cursor.com/docs/cli/installation",
};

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
	/** Not `titleEl`: Obsidian keeps its own element under that name, and the view does not open without it. */
	private headingEl!: HTMLElement;
	private listButton!: ExtraButtonComponent;
	private queueEl!: HTMLElement;
	private composer!: Composer;
	/** The sign-in card on screen, and the message that waits for it. */
	private signIn: { card: SignInCard; draft: Draft | null } | null = null;
	private health: HealthCard | null = null;
	/** A title given before the conversation existed in the agent. */
	private pendingTitle: string | null = null;
	/** Updates are left out while a conversation that is on screen is loaded again. */
	private muted = false;
	/** The agent has answered in this conversation. */
	private answered = false;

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
		new ExtraButtonComponent(header)
			.setIcon("arrow-left")
			.setTooltip(t("backToList"))
			.onClick(() => void this.toggleList());
		this.headingEl = header.createDiv({
			cls: "with-agent-header-title",
			text: t("newChat"),
			attr: { "aria-label": t("renameConversation") },
		});
		this.headingEl.addEventListener("click", () => this.editTitle());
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
				this.headingEl.setText(session.title?.trim() || t("untitled"));
				void this.openSession(session.sessionId);
			},
			onNew: () => void this.newChat(),
			app: this.app,
			isArchived: (id) => this.plugin.settings.archivedSessions.includes(`${this.agent.id}:${id}`),
			setArchived: (id, archived) => void this.setArchived(id, archived),
			onDelete: (session) => this.deleteSession(session.sessionId),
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
	/**
	 * Checks what the chosen agent needs, as a to-do list in the chat: what it needs on this computer,
	 * that it starts, and the sign-in. The list goes away once everything is there.
	 */
	private async warmUp(): Promise<void> {
		const agent = this.agent;
		this.health?.el.remove();
		const prerequisites = prerequisitesOf(agent.id);
		const card = new HealthCard(
			this.transcript.addBlock("with-agent-health"),
			agent.name,
			[
				...prerequisites.map((id) => ({ id, label: prerequisiteLabel(id) })),
				{ id: "connect", label: t("healthConnect") },
				{ id: "signin", label: t("healthSignIn") },
			],
			() => void this.recheckHealth(),
		);
		this.health = card;
		const current = () => this.agent === agent && this.health === card;

		for (const id of prerequisites) {
			const result = checkPrerequisite(id, this.plugin.settings);
			if (result.ok) {
				card.set(id, "ok", result.detail);
				continue;
			}
			card.set(id, "fail", this.prerequisiteProblem(result), this.prerequisiteActions(id));
			card.skipRest();
			return;
		}

		card.set("connect", "running", t("healthConnecting"));
		try {
			await this.ensureClient();
		} catch (err) {
			if (!current()) return;
			if (err instanceof AuthRequiredError) {
				card.set("connect", "ok");
				card.set("signin", "fail", t("healthSignInBelow"));
				this.showFailure(err);
			} else {
				card.set("connect", "fail", errorText(err));
				card.skipRest();
			}
			return;
		}
		if (!current()) return;
		card.set("connect", "ok");
		card.set("signin", "running");
		const state = this.client ? await this.client.authState() : "unknown";
		if (!current()) return;
		if (state === "unauthenticated") {
			card.set("signin", "fail", t("healthSignInBelow"));
			await this.checkSignIn();
			return;
		}
		card.set("signin", "ok", state === "unknown" ? t("healthSignInUnknown") : null);
		this.finishHealth();
	}

	/** Everything is there: the list is not needed any more. */
	private finishHealth(): void {
		if (!this.health) return;
		this.health.el.remove();
		this.health = null;
	}

	private async recheckHealth(): Promise<void> {
		this.removeSignIn();
		const client = this.client;
		this.client = null;
		this.starting = null;
		client?.stop();
		await this.warmUp();
	}

	private prerequisiteProblem(result: PrerequisiteResult): string {
		if (result.problem === "old") return t("healthNodeOld", { found: result.detail ?? "", min: String(MIN_NODE_MAJOR) });
		if (result.problem === "wrongPath") return t("healthWrongPath", { path: result.detail ?? "" });
		const program = PROGRAM_OF[result.id];
		if (program) return `${t("healthMissing")} ${t("healthInstallWith", { install: program.install })}`;
		return t("healthMissing");
	}

	private prerequisiteActions(id: PrerequisiteId): HealthAction[] {
		const program = PROGRAM_OF[id];
		const url = INSTALL_URLS[id];
		const install: HealthAction[] = program
			? [
					{
						text: t("healthCopyInstall"),
						onClick: () => {
							void navigator.clipboard.writeText(program.install);
							new Notice(t("healthCopied"));
						},
					},
				]
			: url
				? [{ text: t("healthInstall"), href: url }]
				: [];
		return [...install, { text: t("healthOpenSettings"), onClick: () => this.openSettings() }];
	}

	private openSettings(): void {
		const setting = (this.app as unknown as { setting?: { open(): void; openTabById(id: string): void } }).setting;
		setting?.open();
		setting?.openTabById(this.plugin.manifest.id);
	}

	/** Claude opens a session without a sign-in and fails only at the first message, so ask before that. */
	private async checkSignIn(): Promise<void> {
		const client = this.client;
		if (!client || (await client.authState()) !== "unauthenticated") return;
		if (this.client !== client || this.busy || this.signIn) return;
		this.showSignIn(new AuthRequiredError("", client.signInMethods), null);
	}

	private async setConfig(configId: string, value: string): Promise<void> {
		try {
			await this.ensureClient();
			await this.client?.setConfigOption(configId, value);
		} catch (err) {
			this.showFailure(err);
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
			this.sessions.render(await client.listSessions(), client.currentSessionId, client.canDeleteSession);
		} catch (err) {
			if (!this.showingList) return;
			if (err instanceof AuthRequiredError) this.sessions.showMessage(t("signInFirst", { agent: this.agent.name }));
			else this.sessions.showMessage(errorText(err), true);
		}
	}

	/** The title turns into a text box; Enter or leaving it saves, Escape keeps the old one. */
	private editTitle(): void {
		if (this.showingList || this.headingEl.querySelector("input")) return;
		const before = this.headingEl.getText();
		this.headingEl.empty();
		const input = this.headingEl.createEl("input", { type: "text", cls: "with-agent-title-input", value: before });
		input.focus();
		input.select();
		let done = false;
		const finish = (save: boolean) => {
			if (done) return;
			done = true;
			const title = input.value.trim();
			this.headingEl.empty();
			this.headingEl.setText(save && title ? title : before);
			if (save && title && title !== before) void this.saveTitle(title);
		};
		input.addEventListener("keydown", (evt) => {
			if (evt.isComposing) return;
			if (evt.key === "Enter") finish(true);
			else if (evt.key === "Escape") finish(false);
		});
		input.addEventListener("blur", () => finish(true));
	}

	/** Saves the title in the agent when the conversation exists there; otherwise once it does. */
	private async saveTitle(title: string): Promise<void> {
		const client = this.client;
		if (!client || !this.answered || !client.currentSessionId) {
			this.pendingTitle = title;
			return;
		}
		this.pendingTitle = null;
		try {
			await client.setSessionTitle(title);
		} catch (err) {
			this.transcript.addError(errorText(err));
		}
	}

	private async setArchived(sessionId: string, archived: boolean): Promise<void> {
		const key = `${this.agent.id}:${sessionId}`;
		const list = this.plugin.settings.archivedSessions.filter((k) => k !== key);
		if (archived) list.push(key);
		this.plugin.settings.archivedSessions = list;
		await this.plugin.saveSettings();
	}

	private async deleteSession(sessionId: string): Promise<void> {
		const client = this.client;
		if (!client) return;
		const wasOpen = client.currentSessionId === sessionId;
		await client.deleteSession(sessionId);
		await this.setArchived(sessionId, false);
		// The conversation on screen is gone; start a new one so nothing is sent to it.
		if (wasOpen) {
			this.clearTranscript();
			this.headingEl.setText(t("newChat"));
			this.composer.setAgentLocked(false);
		}
	}

	private async openSession(sessionId: string): Promise<void> {
		const client = this.client;
		if (!client) return;
		if (sessionId === client.currentSessionId) {
			this.showChat();
			return;
		}
		if (this.busy) await this.stop();
		this.queue = [];
		this.renderQueue();
		this.clearTranscript();
		this.answered = true;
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
			this.showFailure(err);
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
		closePopup();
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
				} else if (!this.muted) {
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
				// A sign-in that was running ended with the agent; its own error goes on the card.
				if (message && this.signIn && this.busy) return;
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
		// A message that waits for the sign-in goes first.
		if (this.busy || this.signIn?.draft) {
			this.queue.push(draft);
			this.renderQueue();
			return;
		}
		void this.run(draft);
	}

	private async run(draft: Draft, echo = true): Promise<void> {
		// A card from before this message is about to be answered or replaced.
		this.removeSignIn();
		if (echo) this.transcript.addUser(draft.text, draft.attachments);
		this.composer.setAgentLocked(true);
		const firstLine = draft.text.trim().split("\n")[0];
		if (firstLine && this.headingEl.getText() === t("newChat")) this.headingEl.setText(firstLine);
		this.setBusy(true);
		this.transcript.startTurn(t("working", { agent: this.agent.name }));
		let ok = false;
		try {
			await this.ensureClient();
			const client = this.client;
			if (!client) return;
			const stopReason = await client.prompt(await this.toPrompt(draft, client));
			ok = stopReason !== "cancelled";
			this.answered = true;
			if (this.pendingTitle) void this.saveTitle(this.pendingTitle);
			this.transcript.endTurn();
			if (stopReason === "cancelled") this.transcript.addNote(t("stopped"));
			else if (stopReason === "refusal") this.transcript.addNote(t("declined", { agent: this.agent.name }));
			else if (stopReason === "max_tokens" || stopReason === "max_turn_requests") {
				this.transcript.addNote(t("limitReached"));
			}
		} catch (err) {
			const said = err instanceof AuthRequiredError ? this.transcript.takeAuthReply() : null;
			this.transcript.endTurn();
			this.showFailure(err, draft, said);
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
		if (!this.busy && !this.signIn?.draft && this.queue.length > 0) {
			const resume = this.queueEl.createDiv({ cls: "with-agent-queue-resume" });
			new ButtonComponent(resume).setButtonText(t("sendNext")).onClick(() => this.sendNextQueued());
		}
	}

	private async stop(): Promise<void> {
		if (this.signIn && this.busy) this.cancelSignIn();
		else await this.client?.cancel();
	}

	private showFailure(err: unknown, draft: Draft | null = null, said: string | null = null): void {
		if (err instanceof AuthRequiredError) this.showSignIn(err, draft, said);
		else this.transcript.addError(errorText(err));
	}

	/** Shows how to sign in. `draft` is sent once that is done. */
	private showSignIn(err: AuthRequiredError, draft: Draft | null, said: string | null = null): void {
		const pending = draft ?? this.signIn?.draft ?? null;
		this.removeSignIn();
		// Nothing has been answered yet, so another agent is still a way out.
		if (!this.answered) this.composer.setAgentLocked(false);
		const detail = said ?? err.message;
		const card = new SignInCard(this.transcript.addBlock("with-agent-signin"), {
			agentName: this.agent.name,
			methods: err.methods,
			hint: this.agent.signInHint,
			expired: /expired|time limit/i.test(detail),
			detail: said || /^(authentication required)?$/i.test(detail.trim()) || err.methods.length > 0 ? undefined : detail,
			hasPending: pending !== null,
			onSignIn: (method) => void this.startSignIn(card, method),
			onCancel: () => this.cancelSignIn(),
			onRecheck: () => void this.recheckSignIn(card),
		});
		this.signIn = { card, draft: pending };
		this.renderQueue();
	}

	private removeSignIn(): void {
		this.signIn?.card.el.remove();
		this.signIn = null;
	}

	private async startSignIn(card: SignInCard, method: SignInMethod): Promise<void> {
		card.showWaiting();
		this.setBusy(true);
		try {
			await this.ensureConnected();
			await this.client?.signIn(method, (url, opened) => {
				if (this.signIn?.card !== card || !this.busy) return;
				card.showLink(url);
				if (!opened) window.open(url);
			});
			if (method.command && this.signIn?.card === card && this.busy) await this.restartAgent();
		} catch (err) {
			// Cancelled, or the chat has moved on.
			if (this.signIn?.card !== card || !this.busy) return;
			this.setBusy(false);
			card.showChoices(
				err instanceof AuthRequiredError
					? t("signInStill", { agent: this.agent.name })
					: t("signInFailed", { reason: errorText(err) }),
			);
			return;
		}
		if (this.signIn?.card === card && this.busy) this.finishSignIn();
	}

	private cancelSignIn(): void {
		const client = this.client;
		this.setBusy(false);
		client?.cancelSignIn();
		// The agent's own sign-in cannot be taken back, so start the agent anew unless a conversation is open in it.
		if (client && !client.hasSession) {
			this.client = null;
			client.stop();
		}
		this.signIn?.card.showChoices(t("signInCancelled"));
	}

	/**
	 * A running agent can hold on to being signed out, so a sign-in made outside it needs a new process.
	 * The conversation and the chosen settings are carried over.
	 */
	private async restartAgent(): Promise<void> {
		const old = this.client;
		const sessionId = this.answered ? old?.currentSessionId : null;
		const config = old?.configOptions ?? [];
		this.client = null;
		old?.stop();
		await this.ensureClient();
		const client = this.client as AgentClient | null;
		if (!client) return;
		if (sessionId) {
			// The conversation is on screen already.
			this.muted = true;
			try {
				await client.loadSession(sessionId);
			} catch (err) {
				if (err instanceof AuthRequiredError) throw err;
				this.transcript.addNote(t("contextLost", { agent: this.agent.name }));
			} finally {
				this.muted = false;
			}
		}
		for (const option of config) {
			const now = client.configOptions.find((o) => o.id === option.id);
			if (option.type !== "select" || now?.type !== "select" || now.currentValue === option.currentValue) continue;
			await client.setConfigOption(option.id, option.currentValue).catch(() => undefined);
		}
	}

	/** After a sign-in in a terminal: look again, and go on if it worked. */
	private async recheckSignIn(card: SignInCard): Promise<void> {
		card.showChecking();
		this.setBusy(true);
		let signedIn = false;
		let problem = t("signInStill", { agent: this.agent.name });
		try {
			await this.restartAgent();
			signedIn = !!this.client && (await this.client.waitForSignIn());
		} catch (err) {
			if (!(err instanceof AuthRequiredError)) problem = errorText(err);
		}
		if (this.signIn?.card !== card) return;
		if (signedIn) this.finishSignIn();
		else {
			this.setBusy(false);
			card.showChoices(problem);
		}
	}

	private finishSignIn(): void {
		this.finishHealth();
		const draft = this.signIn?.draft ?? null;
		this.removeSignIn();
		this.setBusy(false);
		if (draft) void this.run(draft, false);
		else this.sendNextQueued();
	}

	private clearTranscript(): void {
		this.pendingTitle = null;
		this.removeSignIn();
		this.health = null;
		this.transcript.clear();
		this.answered = false;
	}

	private async switchAgent(id: string): Promise<void> {
		if (id === this.agent.id) return;
		const unsent = this.signIn?.draft;
		this.client?.stop();
		this.client = null;
		this.starting = null;
		this.agent = getAgent(id);
		this.plugin.settings.agentId = this.agent.id;
		await this.plugin.saveSettings();
		this.queue = [];
		this.clearTranscript();
		this.headingEl.setText(t("newChat"));
		// The message that waited for the sign-in goes back to the box, for the new agent.
		if (unsent) this.composer.restore(unsent);
		this.composer.setCommands([]);
		this.composer.setConfigOptions([]);
		this.setBusy(false);
		if (this.showingList) void this.showList();
		else void this.warmUp();
	}

	private async newChat(): Promise<void> {
		this.showChat();
		if (this.busy) await this.stop();
		this.queue = [];
		this.renderQueue();
		this.clearTranscript();
		this.headingEl.setText(t("newChat"));
		this.composer.setAgentLocked(false);
		if (this.client?.running) {
			try {
				await this.client.newSession();
				await this.checkSignIn();
			} catch (err) {
				this.showFailure(err);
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

function errorText(err: unknown): string {
	return err instanceof Error ? err.message : String(err);
}
