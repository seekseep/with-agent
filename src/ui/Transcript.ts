import { App, Component, ExtraButtonComponent, FileSystemAdapter, Keymap, MarkdownRenderer, setIcon } from "obsidian";
import type * as acp from "@agentclientprotocol/sdk";
import { renderAttachmentPreview, type Attachment } from "./Composer";
import { isAuthMessage } from "../acp/client";
import { t } from "../i18n";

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

const PLAN_ICONS: Record<string, string> = {
	pending: "circle",
	in_progress: "circle-dot",
	completed: "circle-check",
};

const RENDER_DELAY = 80;

interface StreamBlock {
	el: HTMLElement;
	bodyEl: HTMLElement;
	text: string;
	timer: number | null;
}

interface ToolRow {
	el: HTMLDetailsElement;
	iconEl: HTMLElement;
	titleEl: HTMLElement;
	statusEl: HTMLElement;
	bodyEl: HTMLElement;
}

/** The conversation: messages, tool calls, plans and the working indicator. */
export class Transcript {
	readonly el: HTMLElement;
	private reply: StreamBlock | null = null;
	private thought: StreamBlock | null = null;
	/** User text replayed from a past conversation. */
	private replayedUser: { textEl: HTMLElement; text: string } | null = null;
	private tools = new Map<string, ToolRow>();
	private planEl: HTMLElement | null = null;
	private workingEl: HTMLElement | null = null;
	private stickToBottom = true;

	constructor(
		parent: HTMLElement,
		private readonly app: App,
		private readonly owner: Component,
	) {
		this.el = parent.createDiv({ cls: "with-agent-messages" });
		this.el.addEventListener("scroll", () => {
			const { scrollTop, scrollHeight, clientHeight } = this.el;
			this.stickToBottom = scrollHeight - scrollTop - clientHeight < 40;
		});
		// Agents link notes by their full path; open those in Obsidian instead of the system.
		this.el.addEventListener("click", (evt) => this.onLinkClick(evt), true);
	}

	private onLinkClick(evt: MouseEvent): void {
		// Checked by shape, so it also works for a node of a popout window.
		const node = evt.target as Partial<Element> | null;
		const target = typeof node?.closest === "function" ? node.closest("a") : null;
		if (!target) return;
		const raw = target.getAttribute("data-href") ?? target.getAttribute("href") ?? "";
		const path = vaultRelativePath(raw, vaultBase(this.app));
		if (path === null) return;
		const file = this.app.metadataCache.getFirstLinkpathDest(path, "") ?? this.app.vault.getFileByPath(path);
		if (!file) return;
		evt.preventDefault();
		evt.stopPropagation();
		void this.app.workspace.getLeaf(Keymap.isModEvent(evt)).openFile(file);
	}

	clear(): void {
		this.endTurn();
		this.replayedUser = null;
		this.el.empty();
		this.tools.clear();
		this.planEl = null;
		this.stickToBottom = true;
	}

	addUser(text: string, attachments: Attachment[]): void {
		this.endBlocks();
		const el = this.el.createDiv({ cls: "with-agent-message with-agent-user" });
		if (attachments.length > 0) {
			const list = el.createDiv({ cls: "with-agent-attachments" });
			for (const attachment of attachments) {
				renderAttachmentPreview(list.createDiv({ cls: "with-agent-attachment" }), attachment);
			}
		}
		if (text) el.createDiv({ cls: "with-agent-user-text", text });
		this.stickToBottom = true;
		this.moveWorkingToEnd();
		this.scroll();
	}

	/** Shows the animated dots and a label at the bottom until the turn ends. */
	startTurn(label: string): void {
		if (!this.workingEl) {
			this.workingEl = this.el.createDiv({ cls: "with-agent-working" });
			const dots = this.workingEl.createSpan({ cls: "with-agent-dots" });
			for (let i = 0; i < 3; i++) dots.createSpan({ cls: "with-agent-dot" });
			this.workingEl.createSpan({ cls: "with-agent-working-label" });
		}
		this.workingEl.querySelector(".with-agent-working-label")?.setText(label);
		this.moveWorkingToEnd();
		this.scroll();
	}

	endTurn(): void {
		this.endBlocks();
		this.workingEl?.remove();
		this.workingEl = null;
	}

	/** Takes back a reply that only says the sign-in is missing, and returns its text. */
	takeAuthReply(): string | null {
		const reply = this.reply;
		if (!reply || !isAuthMessage(reply.text)) return null;
		if (reply.timer !== null) window.clearTimeout(reply.timer);
		reply.el.remove();
		this.reply = null;
		return reply.text;
	}

	onUpdate(update: acp.SessionUpdate): void {
		if (update.sessionUpdate !== "user_message_chunk") this.replayedUser = null;
		switch (update.sessionUpdate) {
			case "user_message_chunk":
				this.appendReplayedUser(update.content);
				break;
			case "agent_message_chunk":
				this.endThought();
				this.appendContent(update.content);
				break;
			case "agent_thought_chunk":
				if (update.content.type === "text") this.appendThought(update.content.text);
				break;
			case "tool_call":
				this.endBlocks();
				this.upsertTool(update);
				break;
			case "tool_call_update":
				this.upsertTool(update);
				break;
			case "plan":
				this.renderPlan(update.entries);
				break;
			default:
				return;
		}
		this.moveWorkingToEnd();
		this.scroll();
	}

	addNote(text: string): void {
		this.endBlocks();
		this.el.createDiv({ cls: "with-agent-note", text });
		this.moveWorkingToEnd();
		this.scroll();
	}

	addError(message: string): HTMLElement {
		this.endBlocks();
		const el = this.el.createDiv({ cls: "with-agent-error" });
		el.createEl("pre", { text: message });
		this.moveWorkingToEnd();
		this.scroll();
		return el;
	}

	/** Free-form block, for example sign-in buttons. */
	addBlock(cls: string): HTMLElement {
		this.endBlocks();
		const el = this.el.createDiv({ cls });
		this.moveWorkingToEnd();
		this.scroll();
		return el;
	}

	private appendReplayedUser(content: acp.ContentBlock): void {
		if (!this.replayedUser) {
			this.endBlocks();
			const el = this.el.createDiv({ cls: "with-agent-message with-agent-user" });
			this.replayedUser = { textEl: el.createDiv({ cls: "with-agent-user-text" }), text: "" };
		}
		if (content.type === "text") this.replayedUser.text += content.text;
		else if (content.type === "resource" || content.type === "resource_link") {
			const uri = content.type === "resource" ? content.resource.uri : content.uri;
			const name = decodeURIComponent(uri.split("/").pop() ?? uri);
			this.replayedUser.text += `${this.replayedUser.text ? "\n" : ""}${name}`;
		}
		this.replayedUser.textEl.setText(this.replayedUser.text);
	}

	private appendContent(content: acp.ContentBlock): void {
		if (content.type === "text") {
			this.appendReply(content.text);
		} else if (content.type === "image") {
			this.endReply();
			const el = this.el.createDiv({ cls: "with-agent-message with-agent-agent" });
			el.createEl("img", {
				cls: "with-agent-image",
				attr: { src: `data:${content.mimeType};base64,${content.data}` },
			});
		} else if (content.type === "resource_link") {
			this.appendReply(`[${content.title ?? content.name}](${content.uri})`);
		}
	}

	private appendReply(text: string): void {
		if (!this.reply) {
			const el = this.el.createDiv({ cls: "with-agent-message with-agent-agent" });
			const bodyEl = el.createDiv({ cls: "markdown-rendered" });
			const reply: StreamBlock = { el, bodyEl, text: "", timer: null };
			const actions = el.createDiv({ cls: "with-agent-message-actions" });
			new ExtraButtonComponent(actions)
				.setIcon("copy")
				.setTooltip(t("copy"))
				.onClick(() => void navigator.clipboard.writeText(reply.text));
			this.reply = reply;
		}
		this.reply.text += text;
		this.schedule(this.reply);
	}

	private appendThought(text: string): void {
		if (!this.thought) {
			const el = this.el.createEl("details", { cls: "with-agent-thought" });
			const summary = el.createEl("summary");
			setIcon(summary.createSpan({ cls: "with-agent-thought-icon" }), "brain");
			summary.createSpan({ text: t("thinking") });
			const bodyEl = el.createDiv({ cls: "markdown-rendered" });
			this.thought = { el, bodyEl, text: "", timer: null };
		}
		this.thought.text += text;
		this.schedule(this.thought);
	}

	private schedule(block: StreamBlock): void {
		if (block.timer !== null) return;
		block.timer = window.setTimeout(() => this.render(block), RENDER_DELAY);
	}

	private render(block: StreamBlock): void {
		if (block.timer !== null) {
			window.clearTimeout(block.timer);
			block.timer = null;
		}
		block.bodyEl.empty();
		const bodyEl = block.bodyEl;
		void MarkdownRenderer.render(this.app, block.text, bodyEl, "", this.owner).then(() => addCodeCopyButtons(bodyEl));
		this.scroll();
	}

	private endReply(): void {
		if (this.reply) this.render(this.reply);
		this.reply = null;
	}

	private endThought(): void {
		if (this.thought) this.render(this.thought);
		this.thought = null;
	}

	private endBlocks(): void {
		this.endReply();
		this.endThought();
	}

	private upsertTool(update: acp.ToolCall | acp.ToolCallUpdate): void {
		let row = this.tools.get(update.toolCallId);
		if (!row) {
			const el = this.el.createEl("details", { cls: "with-agent-tool" });
			const summary = el.createEl("summary");
			row = {
				el,
				iconEl: summary.createSpan({ cls: "with-agent-tool-icon" }),
				titleEl: summary.createSpan({ cls: "with-agent-tool-title" }),
				statusEl: summary.createSpan({ cls: "with-agent-tool-status" }),
				bodyEl: el.createDiv({ cls: "with-agent-tool-body" }),
			};
			setIcon(row.iconEl, TOOL_ICONS[update.kind ?? "other"] ?? "wrench");
			this.tools.set(update.toolCallId, row);
		}
		if (update.kind) setIcon(row.iconEl, TOOL_ICONS[update.kind] ?? "wrench");
		if (update.title) row.titleEl.setText(update.title);
		if (update.status) {
			setIcon(row.statusEl, STATUS_ICONS[update.status] ?? "circle");
			row.el.dataset.status = update.status;
		}
		if (update.content && update.content.length > 0) this.renderToolContent(row, update.content);
		else if (row.bodyEl.childElementCount === 0) this.renderToolInput(row, update.rawInput);
		row.el.toggleClass("has-body", row.bodyEl.childElementCount > 0);
	}

	private renderToolInput(row: ToolRow, input: unknown): void {
		if (input === undefined || input === null) return;
		const text = typeof input === "string" ? input : safeJson(input);
		if (text && text !== "{}") row.bodyEl.createEl("pre", { text });
	}

	private renderToolContent(row: ToolRow, content: acp.ToolCallContent[]): void {
		row.bodyEl.empty();
		for (const item of content) {
			if (item.type === "diff") {
				row.bodyEl.createDiv({ cls: "with-agent-diff-path", text: item.path });
				const pre = row.bodyEl.createEl("pre", { cls: "with-agent-diff" });
				for (const line of simpleDiff(item.oldText ?? "", item.newText)) {
					pre.createDiv({ cls: `with-agent-diff-${line.kind}`, text: line.text || " " });
				}
			} else if (item.type === "content") {
				const block = item.content;
				if (block.type === "text") row.bodyEl.createEl("pre", { text: block.text });
				else if (block.type === "image") {
					row.bodyEl.createEl("img", {
						cls: "with-agent-image",
						attr: { src: `data:${block.mimeType};base64,${block.data}` },
					});
				}
			}
		}
	}

	private renderPlan(entries: acp.PlanEntry[]): void {
		if (!this.planEl) {
			this.endBlocks();
			this.planEl = this.el.createDiv({ cls: "with-agent-plan" });
		}
		this.planEl.empty();
		for (const entry of entries) {
			const row = this.planEl.createDiv({ cls: "with-agent-plan-entry" });
			row.dataset.status = entry.status;
			setIcon(row.createSpan({ cls: "with-agent-plan-icon" }), PLAN_ICONS[entry.status] ?? "circle");
			row.createSpan({ text: entry.content });
		}
	}

	private moveWorkingToEnd(): void {
		if (this.workingEl && this.el.lastElementChild !== this.workingEl) this.el.appendChild(this.workingEl);
	}

	private scroll(): void {
		if (this.stickToBottom) this.el.scrollTop = this.el.scrollHeight;
	}
}

function safeJson(value: unknown): string {
	try {
		return JSON.stringify(value, null, 2);
	} catch {
		return "";
	}
}

interface DiffLine {
	kind: "add" | "del" | "same";
	text: string;
}

/** Line diff by longest common subsequence; falls back to old/new for very large texts. */
function simpleDiff(oldText: string, newText: string): DiffLine[] {
	const a = oldText ? oldText.split("\n") : [];
	const b = newText.split("\n");
	if (a.length * b.length > 250_000) {
		return [...a.map((text) => ({ kind: "del" as const, text })), ...b.map((text) => ({ kind: "add" as const, text }))];
	}
	const dp: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
	for (let i = a.length - 1; i >= 0; i--) {
		for (let j = b.length - 1; j >= 0; j--) {
			dp[i]![j] = a[i] === b[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
		}
	}
	const out: DiffLine[] = [];
	let i = 0;
	let j = 0;
	while (i < a.length && j < b.length) {
		if (a[i] === b[j]) {
			out.push({ kind: "same", text: a[i]! });
			i++;
			j++;
		} else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
			out.push({ kind: "del", text: a[i++]! });
		} else {
			out.push({ kind: "add", text: b[j++]! });
		}
	}
	while (i < a.length) out.push({ kind: "del", text: a[i++]! });
	while (j < b.length) out.push({ kind: "add", text: b[j++]! });
	return out;
}

/** Puts a copy button on each code block. Obsidian's own button does not work outside a note. */
function addCodeCopyButtons(container: HTMLElement): void {
	container.querySelectorAll("pre").forEach((pre) => {
		if (pre.querySelector(".with-agent-code-copy")) return;
		pre.querySelectorAll(".copy-code-button").forEach((el) => el.remove());
		pre.addClass("with-agent-code");
		const button = new ExtraButtonComponent(pre).setIcon("copy").setTooltip(t("copy"));
		button.extraSettingsEl.addClass("with-agent-code-copy");
		button.onClick(() => {
			const code = pre.querySelector("code")?.textContent ?? pre.textContent ?? "";
			void navigator.clipboard.writeText(code).then(() => {
				button.setIcon("check");
				window.setTimeout(() => {
					button.setIcon("copy");
				}, 1500);
			});
		});
	});
}

function vaultBase(app: App): string | null {
	const adapter = app.vault.adapter;
	return adapter instanceof FileSystemAdapter ? adapter.getBasePath() : null;
}

/**
 * The vault path a link points to: a full path or file:// URL inside the vault, or a link already relative to it.
 * Null for web links and for files outside the vault.
 */
export function vaultRelativePath(href: string, base: string | null): string | null {
	if (!href || href.startsWith("#") || /^(https?|mailto|obsidian):/i.test(href)) return null;
	let path = href;
	try {
		if (/^file:/i.test(path)) path = decodeURIComponent(new URL(path).pathname);
		else path = decodeURIComponent(path);
	} catch {
		// Keep the text as it is.
	}
	path = path.replace(/^<|>$/g, "").replace(/\\/g, "/");
	// Windows paths from a file:// URL start with "/C:/".
	if (/^\/[A-Za-z]:\//.test(path)) path = path.slice(1);
	const isAbsolute = path.startsWith("/") || /^[A-Za-z]:\//.test(path);
	if (!isAbsolute) return path.split("#")[0] || null;
	if (!base) return null;
	const root = base.replace(/\\/g, "/").replace(/\/$/, "") + "/";
	const sameCase = process.platform === "linux";
	const inside = sameCase ? path.startsWith(root) : path.toLowerCase().startsWith(root.toLowerCase());
	return inside ? path.slice(root.length).split("#")[0] || null : null;
}
