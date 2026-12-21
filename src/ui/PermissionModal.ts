import { App, ButtonComponent, Modal } from "obsidian";
import type { RequestPermissionOutcome, RequestPermissionRequest } from "@agentclientprotocol/sdk";
import { agentText, toolTitle } from "../agentText";
import { t } from "../i18n";

/** Asks whether the agent may run a tool. Closing the modal cancels. */
export function askPermission(
	app: App,
	request: RequestPermissionRequest,
): Promise<RequestPermissionOutcome> {
	return new Promise((resolve) => {
		new PermissionModal(app, request, resolve).open();
	});
}

class PermissionModal extends Modal {
	private outcome: RequestPermissionOutcome = { outcome: "cancelled" };

	constructor(
		app: App,
		private readonly request: RequestPermissionRequest,
		private readonly done: (outcome: RequestPermissionOutcome) => void,
	) {
		super(app);
	}

	onOpen(): void {
		const { toolCall, options } = this.request;
		this.setTitle(toolCall.title ? toolTitle(toolCall.title) : t("allowTool"));

		const detail = describeInput(toolCall.rawInput);
		if (detail) {
			this.contentEl.createEl("pre", { cls: "with-agent-permission-detail", text: detail });
		}
		// What would be replaced and what would be written: the agent's diff when it sends one, otherwise the tool's input.
		const removed = describeRemoved(toolCall.content, toolCall.rawInput);
		if (removed) {
			this.contentEl.createDiv({ cls: "with-agent-permission-label", text: t("permissionRemoved") });
			this.contentEl.createEl("pre", { cls: "with-agent-permission-detail with-agent-permission-change", text: removed });
		}
		const change = describeChange(toolCall.content, toolCall.rawInput);
		if (change) {
			this.contentEl.createDiv({ cls: "with-agent-permission-label", text: t("permissionContent") });
			this.contentEl.createEl("pre", { cls: "with-agent-permission-detail with-agent-permission-change", text: change });
		}

		const buttons = this.contentEl.createDiv({ cls: "modal-button-container" });
		for (const option of options) {
			const button = new ButtonComponent(buttons).setButtonText(agentText(option.name)).onClick(() => {
				this.outcome = { outcome: "selected", optionId: option.optionId };
				this.close();
			});
			if (option.kind === "allow_once") button.setCta();
			if (option.kind === "reject_once" || option.kind === "reject_always") button.setDestructive();
		}
	}

	onClose(): void {
		this.contentEl.empty();
		this.done(this.outcome);
	}
}

function describeInput(input: unknown): string {
	if (input === undefined || input === null) return "";
	if (typeof input === "string") return input;
	if (typeof input === "object") {
		const record = input as Record<string, unknown>;
		for (const key of ["command", "file_path", "path", "url", "pattern"]) {
			const value = record[key];
			if (typeof value === "string") return value;
		}
	}
	try {
		return JSON.stringify(input, null, 2);
	} catch {
		return "";
	}
}

const MAX_CHANGE = 4000;

function clip(text: string): string {
	return text.length > MAX_CHANGE ? `${text.slice(0, MAX_CHANGE)}\n…` : text;
}

/** The text an edit replaces: the diff's old text, or old_string / oldText in the input. Empty for a new file. */
function describeRemoved(content: unknown, input: unknown): string {
	const parts: string[] = [];
	if (Array.isArray(content)) {
		for (const item of content as { type?: string; oldText?: unknown }[]) {
			if (item?.type === "diff" && typeof item.oldText === "string" && item.oldText) parts.push(item.oldText);
		}
	}
	if (parts.length === 0 && input && typeof input === "object") {
		const record = input as Record<string, unknown>;
		for (const key of ["old_string", "oldText"]) {
			const value = record[key];
			if (typeof value === "string" && value) {
				parts.push(value);
				break;
			}
		}
	}
	return clip(parts.join("\n\n"));
}

function describeChange(content: unknown, input: unknown): string {
	const parts: string[] = [];
	if (Array.isArray(content)) {
		for (const item of content as { type?: string; newText?: unknown }[]) {
			if (item?.type === "diff" && typeof item.newText === "string") parts.push(item.newText);
		}
	}
	if (parts.length === 0 && input && typeof input === "object") {
		const record = input as Record<string, unknown>;
		for (const key of ["content", "new_string", "newText", "text"]) {
			const value = record[key];
			if (typeof value === "string") {
				parts.push(value);
				break;
			}
		}
	}
	return clip(parts.join("\n\n"));
}
