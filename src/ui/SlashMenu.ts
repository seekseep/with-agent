import type { AvailableCommand, SessionConfigOption } from "@agentclientprotocol/sdk";
import { setIcon, setTooltip } from "obsidian";
import { selectChoices } from "./config";
import { agentText } from "../agentText";
import { t } from "../i18n";

/** Obsidian's tooltips are up to 300px wide, plus the arrow and a margin. */
const TOOLTIP_WIDTH = 320;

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
 * its settings such as the model. Styled like the plugin's popups.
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
		this.el = parent.createDiv({ cls: "with-agent-slash with-agent-hidden" });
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
		// A new list starts at its first row, not where the last one was left.
		if (!this.isOpen || match[1] !== this.query) {
			this.openConfigId = null;
			this.selected = 0;
		}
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
				this.closeConfig();
			} else {
				this.hide();
			}
			return true;
		}
		if (evt.key === "ArrowLeft" && this.openConfigId) {
			this.closeConfig();
			return true;
		}
		return false;
	}

	private closeConfig(): void {
		this.openConfigId = null;
		this.selected = 0;
		this.render();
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
		// Names that start with the text first, then other names, then matches in the description only.
		const rank = (c: AvailableCommand) => {
			const at = c.name.toLowerCase().indexOf(query);
			if (at >= 0) return at === 0 ? 0 : 1;
			return c.description.toLowerCase().includes(query) ? 2 : 3;
		};
		const commands = this.commands
			.filter((c) => rank(c) < 3)
			.sort((a, b) => rank(a) - rank(b))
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
					this.selected = Math.max(0, selectChoices(o).findIndex((c) => c.value === currentValue(o)));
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
			this.el.createDiv({ cls: "with-agent-popup-heading", text: t("noMatches") });
			return;
		}
		const placement = this.tooltipSide();
		for (const section of sections) {
			this.el.createDiv({ cls: "with-agent-popup-heading", text: section.title });
			for (const item of section.items) {
				const index = this.items.length;
				this.items.push(item);
				const row = this.el.createDiv({ cls: "with-agent-popup-item with-agent-slash-item" });
				const text = row.createDiv({ cls: "with-agent-popup-text" });
				text.createDiv({ cls: "with-agent-popup-title", text: item.title });
				// Like the Claude app: names only, the description shows beside the row on hover.
				if (item.note) setTooltip(row, item.note, { placement, classes: ["with-agent-tooltip"] });
				if (item.checked) setIcon(row.createSpan({ cls: "with-agent-popup-check" }), "check");
				if (item.more) setIcon(row.createSpan({ cls: "with-agent-popup-icon" }), "chevron-right");
				row.addEventListener("mousemove", () => this.select(index));
				row.addEventListener("mousedown", (evt) => {
					evt.preventDefault();
					item.run();
				});
			}
		}
		this.select(Math.min(this.selected, this.items.length - 1));
	}

	/** Beside the menu where the description fits: in the right sidebar there is no room on the right. */
	private tooltipSide(): "right" | "left" | "top" {
		const { left, right } = this.el.getBoundingClientRect();
		if (right + TOOLTIP_WIDTH <= this.el.win.innerWidth) return "right";
		return left >= TOOLTIP_WIDTH ? "left" : "top";
	}

	private select(index: number): void {
		this.selected = Math.max(0, index);
		const rows = this.el.querySelectorAll(".with-agent-slash-item");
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
