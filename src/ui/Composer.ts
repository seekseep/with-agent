import {
	App,
	ButtonComponent,
	ExtraButtonComponent,
	FuzzySuggestModal,
	Notice,
	TextAreaComponent,
	TFile,
	setIcon,
} from "obsidian";
import type { AvailableCommand, SessionConfigOption } from "@agentclientprotocol/sdk";
import { SlashMenu } from "./SlashMenu";
import { Picker } from "./Picker";
import { togglePopup } from "./Popup";
import { TOOLBAR_CATEGORIES, selectChoices } from "./config";
import { agentText } from "../agentText";
import { t } from "../i18n";

export interface ImageAttachment {
	kind: "image";
	name: string;
	mimeType: string;
	/** base64, without the data: prefix */
	data: string;
}

export interface NoteAttachment {
	kind: "note";
	file: TFile;
	/** The open note that goes with every message: sent as a link, not its text. */
	current?: boolean;
}

export type Attachment = ImageAttachment | NoteAttachment;

export interface Draft {
	text: string;
	attachments: Attachment[];
}

export interface ComposerOptions {
	agents: { id: string; name: string }[];
	agentId: string;
	onSubmit(draft: Draft): void;
	onStop(): void;
	onAgentChange(id: string): void;
	onConfigChange(configId: string, value: string): void;
	app: App;
}

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_INPUT_HEIGHT = 240;

/** One rounded box: attachments, the text, and a toolbar with +, agent and send. */
export class Composer {
	readonly el: HTMLElement;
	private readonly input: TextAreaComponent;
	private readonly attachmentsEl: HTMLElement;
	private readonly sendButton: ButtonComponent;
	private readonly agentPicker: Picker;
	private readonly fileInput: HTMLInputElement;
	private readonly configEl: HTMLElement;
	private readonly slash: SlashMenu;
	private attachments: Attachment[] = [];
	/** The open note, attached to every message unless the user removes it. */
	private currentNote: TFile | null = null;
	private currentDismissed = false;
	private busy = false;
	private agentName: string;
	private readonly pickersEl: HTMLElement;

	constructor(parent: HTMLElement, private readonly options: ComposerOptions) {
		this.el = parent.createDiv({ cls: "with-agent-composer" });
		this.agentName = options.agents.find((a) => a.id === options.agentId)?.name ?? "";

		this.slash = new SlashMenu(this.el, {
			insert: (text) => this.replaceSlash(text),
			setConfig: (id, value) => options.onConfigChange(id, value),
			close: () => this.slash.hide(),
		});
		this.attachmentsEl = this.el.createDiv({ cls: "with-agent-attachments" });

		this.input = new TextAreaComponent(this.el);
		this.input.inputEl.addClass("with-agent-input");
		this.input.inputEl.rows = 1;
		this.input.inputEl.addEventListener("input", () => this.updateSlash());
		this.input.inputEl.addEventListener("click", () => this.updateSlash());
		this.input.inputEl.addEventListener("blur", () => this.slash.hide());
		this.input.inputEl.addEventListener("keydown", (evt) => {
			if (this.slash.onKeyDown(evt)) {
				evt.preventDefault();
				return;
			}
			if (evt.key === "Enter" && !evt.shiftKey && !evt.isComposing) {
				evt.preventDefault();
				this.submit();
			}
		});
		this.input.inputEl.addEventListener("paste", (evt) => this.onPaste(evt));
		this.el.addEventListener("dragover", (evt) => {
			if (hasFiles(evt.dataTransfer)) {
				evt.preventDefault();
				this.el.addClass("is-dragover");
			}
		});
		this.el.addEventListener("dragleave", () => this.el.removeClass("is-dragover"));
		this.el.addEventListener("drop", (evt) => {
			this.el.removeClass("is-dragover");
			if (!hasFiles(evt.dataTransfer)) return;
			evt.preventDefault();
			void this.addFiles(Array.from(evt.dataTransfer?.files ?? []));
		});

		this.fileInput = this.el.createEl("input", {
			type: "file",
			attr: { accept: "image/*", multiple: "" },
			cls: "with-agent-hidden",
		});
		this.fileInput.addEventListener("change", () => {
			void this.addFiles(Array.from(this.fileInput.files ?? []));
			this.fileInput.value = "";
		});

		const toolbar = this.el.createDiv({ cls: "with-agent-toolbar" });
		const left = toolbar.createDiv({ cls: "with-agent-toolbar-left" });
		const addButton = new ExtraButtonComponent(left).setIcon("plus").setTooltip(t("add"));
		addButton.onClick(() => this.openAddMenu(addButton.extraSettingsEl));

		// The agent and the session settings sit in one row under the box, so the box stays tidy when narrow.
		this.pickersEl = parent.createDiv({ cls: "with-agent-pickers" });
		this.agentPicker = new Picker(this.pickersEl, t("agent"), (id) => {
			this.agentName = options.agents.find((a) => a.id === id)?.name ?? "";
			this.updatePlaceholder();
			options.onAgentChange(id);
		});
		this.agentPicker.setChoices(
			options.agents.map((a) => ({ value: a.id, name: a.name })),
			options.agentId,
		);

		this.configEl = this.pickersEl.createDiv({ cls: "with-agent-config" });

		const right = toolbar.createDiv({ cls: "with-agent-toolbar-right" });
		this.sendButton = new ButtonComponent(right).setCta().onClick(() => {
			if (this.busy && this.isEmpty()) options.onStop();
			else this.submit();
		});
		this.sendButton.buttonEl.addClass("with-agent-send");
		this.input.onChange(() => {
			this.autosize();
			this.updateSendButton();
		});
		// The height follows the text, also when the view gets narrower or wider.
		new ResizeObserver(() => this.autosize()).observe(this.el);

		this.updatePlaceholder();
		this.updateSendButton();
	}

	/** The agent's slash commands, from `available_commands_update`. */
	setCommands(commands: AvailableCommand[]): void {
		this.slash.setCommands(commands);
	}

	/** The session's settings (model, effort, mode, …). The common ones get a dropdown. */
	setConfigOptions(config: SessionConfigOption[]): void {
		this.slash.setConfig(config);
		this.configEl.empty();
		for (const category of TOOLBAR_CATEGORIES) {
			const option = config.find((o) => o.category === category && o.type === "select");
			if (!option) continue;
			new Picker(this.configEl, agentText(option.name), (value) => this.options.onConfigChange(option.id, value)).setChoices(
				selectChoices(option).map((c) => {
					const name = agentText(c.name);
					return {
						value: c.value,
						name,
						short: category === "thought_level" ? t("effortShort", { name }) : undefined,
						description: c.description && agentText(c.description),
					};
				}),
				String(option.currentValue),
			);
		}
	}

	focus(): void {
		this.input.inputEl.focus();
	}

	setBusy(busy: boolean): void {
		this.busy = busy;
		this.updatePlaceholder();
		this.updateSendButton();
	}

	/** Puts a queued message back into the box so it can be edited. */
	restore(draft: Draft): void {
		this.input.setValue(draft.text);
		this.attachments = draft.attachments.filter((a) => !(a.kind === "note" && a.current));
		this.renderAttachments();
		this.autosize();
		this.updateSendButton();
		this.focus();
	}

	private updateSlash(): void {
		const el = this.input.inputEl;
		this.slash.update(el.value.slice(0, el.selectionStart ?? el.value.length));
	}

	/** Replaces the "/…" at the start of the message. */
	private replaceSlash(text: string): void {
		const el = this.input.inputEl;
		const cursor = el.selectionStart ?? el.value.length;
		const rest = el.value.slice(cursor);
		this.input.setValue(text + rest);
		el.setSelectionRange(text.length, text.length);
		this.autosize();
		this.updateSendButton();
		this.focus();
	}

	private isEmpty(): boolean {
		return this.input.getValue().trim() === "" && this.attachments.length === 0;
	}

	private submit(): void {
		if (this.isEmpty()) return;
		this.slash.hide();
		const draft: Draft = { text: this.input.getValue().trim(), attachments: this.outgoing() };
		this.input.setValue("");
		this.attachments = [];
		this.renderAttachments();
		this.autosize();
		this.updateSendButton();
		this.options.onSubmit(draft);
	}

	private updatePlaceholder(): void {
		this.input.setPlaceholder(this.busy ? t("queuePlaceholder") : t("messagePlaceholder", { agent: this.agentName }));
	}

	/** Send when there is something to send; stop while the agent works and the box is empty. */
	private updateSendButton(): void {
		const stop = this.busy && this.isEmpty();
		this.sendButton.setIcon(stop ? "square" : "arrow-up");
		this.sendButton.setTooltip(stop ? t("stop") : this.busy ? t("queue") : t("send"));
		this.sendButton.setDisabled(!stop && this.isEmpty());
	}

	private autosize(): void {
		const el = this.input.inputEl;
		// Measured with the height let go, then set through a CSS variable the stylesheet reads.
		el.setCssProps({ "--with-agent-input-height": "auto" });
		el.setCssProps({ "--with-agent-input-height": `${Math.min(el.scrollHeight, MAX_INPUT_HEIGHT)}px` });
	}

	private openAddMenu(anchor: HTMLElement): void {
		togglePopup(anchor, [
			{ title: t("addFiles"), icon: "paperclip", run: () => this.fileInput.click() },
			{
				title: t("addNote"),
				icon: "file-text",
				run: () => new NotePicker(this.options.app, (file) => this.addNote(file)).open(),
			},
			{ title: t("slashCommands"), icon: "square-slash", run: () => this.startSlashCommand() },
		]);
	}

	/** Starts the input with "/" so the command list opens, as typing it would. */
	private startSlashCommand(): void {
		const el = this.input.inputEl;
		if (!el.value.startsWith("/")) el.value = `/${el.value}`;
		el.focus();
		el.setSelectionRange(1, 1);
		this.autosize();
		this.updateSlash();
	}

	/** The agent cannot change inside a conversation: it is chosen again from a new chat. */
	setAgentLocked(locked: boolean): void {
		this.agentPicker.setDisabled(locked, t("agentLocked"));
	}

	/** Follows the open note. A note the user removed comes back when another note is opened. */
	setCurrentNote(file: TFile | null): void {
		if (file?.path === this.currentNote?.path) return;
		this.currentNote = file;
		this.currentDismissed = false;
		this.renderAttachments();
	}

	/** The attachments to send: the ones added, and the open note. */
	private outgoing(): Attachment[] {
		const out = [...this.attachments];
		const note = this.currentNote;
		if (note && !this.currentDismissed && !out.some((a) => a.kind === "note" && a.file.path === note.path)) {
			out.unshift({ kind: "note", file: note, current: true });
		}
		return out;
	}

	private addNote(file: TFile): void {
		if (this.attachments.some((a) => a.kind === "note" && a.file.path === file.path)) return;
		this.attachments.push({ kind: "note", file });
		this.renderAttachments();
		this.updateSendButton();
	}

	private onPaste(evt: ClipboardEvent): void {
		const files = Array.from(evt.clipboardData?.files ?? []).filter((f) => f.type.startsWith("image/"));
		if (files.length === 0) return;
		evt.preventDefault();
		void this.addFiles(files);
	}

	private async addFiles(files: File[]): Promise<void> {
		for (const file of files) {
			if (!file.type.startsWith("image/")) continue;
			if (file.size > MAX_IMAGE_BYTES) {
				new Notice(t("imageTooLarge", { name: file.name }));
				continue;
			}
			const data = arrayBufferToBase64(await file.arrayBuffer());
			this.attachments.push({ kind: "image", name: file.name || "image", mimeType: file.type, data });
		}
		this.renderAttachments();
		this.updateSendButton();
	}

	private renderAttachments(): void {
		this.attachmentsEl.empty();
		const shown = this.outgoing();
		this.attachmentsEl.toggleClass("with-agent-hidden", shown.length === 0);
		for (const attachment of shown) {
			const chip = this.attachmentsEl.createDiv({ cls: "with-agent-attachment" });
			renderAttachmentPreview(chip, attachment);
			const remove = new ExtraButtonComponent(chip).setIcon("x").setTooltip(t("remove"));
			remove.extraSettingsEl.addClass("with-agent-attachment-remove");
			remove.onClick(() => {
				if (attachment.kind === "note" && attachment.current) this.currentDismissed = true;
				else this.attachments.splice(this.attachments.indexOf(attachment), 1);
				this.renderAttachments();
				this.updateSendButton();
			});
		}
	}
}

class NotePicker extends FuzzySuggestModal<TFile> {
	constructor(
		app: App,
		private readonly choose: (file: TFile) => void,
	) {
		super(app);
		this.setPlaceholder(t("attachNote"));
	}

	getItems(): TFile[] {
		return this.app.vault.getMarkdownFiles();
	}

	getItemText(file: TFile): string {
		return file.path;
	}

	onChooseItem(file: TFile): void {
		this.choose(file);
	}
}

/** A thumbnail for an image, or an icon and name for a note. */
export function renderAttachmentPreview(el: HTMLElement, attachment: Attachment): void {
	if (attachment.kind === "image") {
		el.addClass("is-image");
		el.createEl("img", {
			attr: { src: `data:${attachment.mimeType};base64,${attachment.data}`, alt: attachment.name },
		});
	} else {
		el.addClass("is-note");
		el.toggleClass("is-current", !!attachment.current);
		setIcon(el.createSpan({ cls: "with-agent-attachment-icon" }), "file-text");
		el.createSpan({ cls: "with-agent-attachment-name", text: attachment.file.basename });
	}
}

function hasFiles(transfer: DataTransfer | null): boolean {
	return !!transfer && Array.from(transfer.types).includes("Files");
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
	const bytes = new Uint8Array(buffer);
	let binary = "";
	const chunk = 0x8000;
	for (let i = 0; i < bytes.length; i += chunk) {
		binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
	}
	return btoa(binary);
}
