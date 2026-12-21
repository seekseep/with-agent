import { Menu, setIcon } from "obsidian";

export interface PickerChoice {
	value: string;
	name: string;
	description?: string | null;
}

/**
 * A compact button that opens a popup menu of choices above it, like the pickers in the Claude app.
 * Used instead of the OS select for the agent, model, effort and mode.
 */
export class Picker {
	readonly el: HTMLElement;
	private readonly labelEl: HTMLElement;
	private choices: PickerChoice[] = [];
	private value = "";
	private disabled = false;

	constructor(
		parent: HTMLElement,
		private readonly label: string,
		private readonly onChange: (value: string) => void,
	) {
		this.el = parent.createEl("button", { cls: "with-agent-picker clickable-icon", attr: { "aria-label": label } });
		this.labelEl = this.el.createSpan({ cls: "with-agent-picker-label" });
		setIcon(this.el.createSpan({ cls: "with-agent-picker-chevron" }), "chevron-down");
		this.el.addEventListener("click", (evt) => {
			evt.preventDefault();
			this.open();
		});
	}

	setChoices(choices: PickerChoice[], value: string): this {
		this.choices = choices;
		this.setValue(value);
		return this;
	}

	setValue(value: string): this {
		this.value = value;
		this.labelEl.setText(this.choices.find((c) => c.value === value)?.name ?? value);
		return this;
	}

	/** A disabled picker shows its value as plain text, with a tooltip saying why. */
	setDisabled(disabled: boolean, reason = ""): this {
		this.disabled = disabled;
		this.el.toggleClass("is-disabled", disabled);
		this.el.setAttr("aria-disabled", String(disabled));
		this.el.setAttr("aria-label", disabled && reason ? reason : this.label);
		return this;
	}

	private open(): void {
		if (this.disabled || this.choices.length === 0) return;
		const menu = new Menu();
		for (const choice of this.choices) {
			menu.addItem((item) => {
				const title = createFragment((f) => {
					f.createDiv({ cls: "with-agent-picker-item-name", text: choice.name });
					if (choice.description) f.createDiv({ cls: "with-agent-picker-item-desc", text: choice.description });
				});
				item.setTitle(title)
					.setChecked(choice.value === this.value)
					.onClick(() => {
						if (choice.value === this.value) return;
						this.setValue(choice.value);
						this.onChange(choice.value);
					});
			});
		}
		showMenuAbove(menu, this.el);
	}
}

/** Opens a menu upwards from a button, as the composer sits at the bottom of the view. */
export function showMenuAbove(menu: Menu, anchor: HTMLElement): void {
	const rect = anchor.getBoundingClientRect();
	menu.showAtPosition({ x: rect.left, y: rect.top }, anchor.doc);
	// Menu does not expose its element in the API; without it the menu simply stays where Obsidian put it.
	const dom = (menu as unknown as { dom?: HTMLElement }).dom;
	if (!dom) return;
	dom.addClass("with-agent-picker-menu");
	const top = rect.top - dom.offsetHeight - 6;
	if (top >= 0) dom.style.top = `${top}px`;
}
