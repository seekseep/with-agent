import { setIcon } from "obsidian";
import { togglePopup } from "./Popup";

export interface PickerChoice {
	value: string;
	name: string;
	/** Shown on the button instead of the name, where the name alone says too little. */
	short?: string;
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
		this.el = parent.createEl("button", { cls: "with-agent-picker clickable-icon", attr: { "aria-label": label, "aria-haspopup": "listbox" } });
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
		const choice = this.choices.find((c) => c.value === value);
		this.labelEl.setText(choice?.short ?? choice?.name ?? value);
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
		const items = this.choices.map((choice) => ({
			title: choice.name,
			description: choice.description,
			checked: choice.value === this.value,
			run: () => {
				if (choice.value === this.value) return;
				this.setValue(choice.value);
				this.onChange(choice.value);
			},
		}));
		togglePopup(this.el, items, this.label);
	}
}
