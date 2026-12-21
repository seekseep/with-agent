import { App, ButtonComponent, Modal } from "obsidian";
import type { RequestPermissionOutcome, RequestPermissionRequest } from "@agentclientprotocol/sdk";
import { agentText } from "../agentText";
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
		this.setTitle(toolCall.title ?? t("allowTool"));

		const detail = describeInput(toolCall.rawInput);
		if (detail) {
			this.contentEl.createEl("pre", { cls: "with-agent-permission-detail", text: detail });
		}

		const buttons = this.contentEl.createDiv({ cls: "modal-button-container" });
		for (const option of options) {
			const button = new ButtonComponent(buttons).setButtonText(agentText(option.name)).onClick(() => {
				this.outcome = { outcome: "selected", optionId: option.optionId };
				this.close();
			});
			if (option.kind === "allow_once") button.setCta();
			// The warning look by class: setWarning() is deprecated and setDestructive() is newer than minAppVersion.
			if (option.kind === "reject_once" || option.kind === "reject_always") button.buttonEl.addClass("mod-warning");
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
