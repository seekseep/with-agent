import type { AvailableCommand, SessionConfigOption } from "@agentclientprotocol/sdk";
import { setIcon } from "obsidian";
import { selectChoices } from "./config";
import { agentText } from "../agentText";
import { t } from "../i18n";

/** One row of the menu. */
interface Item {
	title: string;
	note?: string;
	checked?: boolean;
	/** Rows with `more` open a second list, like the model picker. */
	more?: boolean;
	run(): void;
}

interface Section {
	title: string;
	items: Item[];
}

export interface SlashMenuOptions {
	/** Replace the "/…" the user typed with this text. */
	insert(text: string): void;
	setConfig(configId: string, value: string): void;
	close(): void;
}

/**
 * The list that opens when the message starts with "/": the agent's commands, and
 * its settings such as the model. Built with Obsidian's suggestion styles.
 */
export class SlashMenu {
	readonly el: HTMLElement;
	private commands: AvailableCommand[] = [];
	private config: SessionConfigOption[] = [];
	/** When set, the menu lists the values of this setting. */
	private openConfigId: string | null = null;
	private query = "";
	private items: Item[] = [];
	private selected = 0;

	constructor(parent: HTMLElement, private readonly options: SlashMenuOptions) {
		this.el = parent.createDiv({ cls: "with-agent-slash suggestion-container with-agent-hidden" });
	}

	get isOpen(): boolean {
		return !this.el.hasClass("with-agent-hidden");
	}

	setCommands(commands: AvailableCommand[]): void {
		this.commands = commands;
		if (this.isOpen) this.render();
	}

	setConfig(config: SessionConfigOption[]): void {
		this.config = config;
		if (this.isOpen) this.render();
	}

	/** Called on every input change with the text before the cursor. */
	update(textBeforeCursor: string): void {
		const match = /^\/(\S*)$/.exec(textBeforeCursor);
		if (!match) {
			this.hide();
			return;
		}
		if (match[1] !== this.query) this.openConfigId = null;
		this.query = match[1] ?? "";
		this.el.removeClass("with-agent-hidden");
		this.render();
	}

	hide(): void {
		this.openConfigId = null;
		this.el.addClass("with-agent-hidden");
	}

	/** Arrow keys, Enter, Tab and Escape while the menu is open. Returns true when handled. */
	onKeyDown(evt: KeyboardEvent): boolean {
		if (!this.isOpen || evt.isComposing) return false;
		if (evt.key === "ArrowDown" || evt.key === "ArrowUp") {
			const step = evt.key === "ArrowDown" ? 1 : -1;
			this.select((this.selected + step + this.items.length) % Math.max(this.items.length, 1));
			return true;
		}
		if (evt.key === "Enter" || evt.key === "Tab") {
			const item = this.items[this.selected];
			if (!item) return false;
			item.run();
			return true;
		}
		if (evt.key === "Escape") {
			if (this.openConfigId) {
				this.openConfigId = null;
				this.render();
			} else {
				this.hide();
			}
			return true;
		}
		if (evt.key === "ArrowLeft" && this.openConfigId) {
			this.openConfigId = null;
			this.render();
			return true;
		}
		return false;
	}

	private sections(): Section[] {
		const query = this.query.toLowerCase();
		const open = this.config.find((o) => o.id === this.openConfigId);
		if (open) {
			return [
				{
					title: agentText(open.name),
					items: selectChoices(open).map((choice) => ({
						title: agentText(choice.name),
						note: choice.description ? agentText(choice.description) : undefined,
						checked: choice.value === currentValue(open),
						run: () => {
							this.options.setConfig(open.id, choice.value);
							this.options.insert("");
							this.hide();
						},
					})),
				},
			];
		}

		const sections: Section[] = [];
		const commands = this.commands
			.filter((c) => c.name.toLowerCase().includes(query) || c.description.toLowerCase().includes(query))
			.map<Item>((c) => ({
				title: `/${c.name}`,
				note: c.description,
				run: () => {
					this.options.insert(`/${c.name} `);
					this.hide();
				},
			}));
		if (commands.length > 0) sections.push({ title: t("commands"), items: commands });

		const settings = this.config
			.filter((o) => o.type === "select" && `${o.name} ${agentText(o.name)}`.toLowerCase().includes(query))
			.map<Item>((o) => ({
				title: agentText(o.name),
				note: currentName(o),
				more: true,
				run: () => {
					this.openConfigId = o.id;
					this.render();
				},
			}));
		if (settings.length > 0) sections.push({ title: t("settingsSection"), items: settings });
		return sections;
	}

	private render(): void {
		this.el.empty();
		this.items = [];
		const sections = this.sections();
		if (sections.length === 0) {
			this.el.createDiv({ cls: "suggestion-empty", text: t("noMatches") });
			return;
		}
		const list = this.el.createDiv({ cls: "suggestion" });
		for (const section of sections) {
			list.createDiv({ cls: "with-agent-slash-section", text: section.title });
			for (const item of section.items) {
				const index = this.items.length;
				this.items.push(item);
				const row = list.createDiv({ cls: "suggestion-item mod-complex" });
				const content = row.createDiv({ cls: "suggestion-content" });
				content.createDiv({ cls: "suggestion-title", text: item.title });
				const aux = row.createDiv({ cls: "suggestion-aux" });
				if (item.note) aux.createSpan({ cls: "suggestion-flair with-agent-slash-note", text: item.note });
				if (item.checked) setIcon(aux.createSpan({ cls: "suggestion-flair" }), "check");
				if (item.more) setIcon(aux.createSpan({ cls: "suggestion-flair" }), "chevron-right");
				row.addEventListener("mousemove", () => this.select(index));
				row.addEventListener("mousedown", (evt) => {
					evt.preventDefault();
					item.run();
				});
			}
		}
		this.select(Math.min(this.selected, this.items.length - 1));
	}

	private select(index: number): void {
		this.selected = Math.max(0, index);
		const rows = this.el.querySelectorAll(".suggestion-item");
		rows.forEach((row, i) => row.toggleClass("is-selected", i === this.selected));
		rows[this.selected]?.scrollIntoView({ block: "nearest" });
	}
}

function currentValue(option: SessionConfigOption): string {
	return String(option.currentValue);
}

function currentName(option: SessionConfigOption): string {
	const value = currentValue(option);
	return agentText(selectChoices(option).find((c) => c.value === value)?.name ?? value);
}
