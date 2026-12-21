import { setIcon } from "obsidian";

export interface PopupItem {
	title: string;
	description?: string | null;
	icon?: string;
	/** Set for a choice: the chosen one has a check mark. */
	checked?: boolean;
	run(): void;
}

const GAP = 6;
const EDGE = 8;

let open: Popup | null = null;

/** Opens a popup at a button, or closes it when it is open there already. */
export function togglePopup(anchor: HTMLElement, items: PopupItem[], heading?: string): void {
	const wasHere = open?.anchor === anchor;
	open?.close();
	if (!wasHere) open = new Popup(anchor, items, heading);
}

export function closePopup(): void {
	open?.close();
}

/**
 * The plugin's own popup menu. Obsidian's Menu is drawn by the system on macOS, which leaves no room for
 * descriptions or styles.
 */
class Popup {
	private readonly el: HTMLElement;
	private readonly rows: HTMLElement[] = [];
	private readonly cleanup = new AbortController();
	private selected = -1;

	constructor(
		readonly anchor: HTMLElement,
		private readonly items: PopupItem[],
		heading?: string,
	) {
		const { doc, win } = anchor;
		const choice = items.some((item) => item.checked !== undefined);
		this.el = doc.body.createDiv({
			cls: "with-agent-popup",
			attr: { role: choice ? "listbox" : "menu", tabindex: "-1" },
		});
		if (heading) {
			this.el.setAttr("aria-label", heading);
			this.el.createDiv({ cls: "with-agent-popup-heading", text: heading });
		}
		items.forEach((item, index) => {
			const row = this.el.createDiv({ cls: "with-agent-popup-item", attr: { role: choice ? "option" : "menuitem" } });
			if (item.icon) setIcon(row.createSpan({ cls: "with-agent-popup-icon" }), item.icon);
			const text = row.createDiv({ cls: "with-agent-popup-text" });
			text.createDiv({ cls: "with-agent-popup-title", text: item.title });
			if (item.description) text.createDiv({ cls: "with-agent-popup-desc", text: item.description });
			if (choice) {
				row.setAttr("aria-selected", String(!!item.checked));
				const check = row.createSpan({ cls: "with-agent-popup-check" });
				if (item.checked) setIcon(check, "check");
			}
			row.addEventListener("mousemove", () => this.select(index));
			row.addEventListener("click", () => this.run(index));
			this.rows.push(row);
		});

		const { signal } = this.cleanup;
		doc.addEventListener(
			"pointerdown",
			(evt) => {
				const target = evt.target as Node | null;
				// The button itself closes the popup through `togglePopup`.
				if (!this.el.contains(target) && !anchor.contains(target)) this.close();
			},
			{ capture: true, signal },
		);
		win.addEventListener("resize", () => this.close(), { signal });
		win.addEventListener("blur", () => this.close(), { signal });
		this.el.addEventListener("keydown", (evt) => this.onKeyDown(evt));

		anchor.setAttr("aria-expanded", "true");
		this.place();
		this.el.focus({ preventScroll: true });
		this.select(Math.max(0, items.findIndex((item) => item.checked)), true);
	}

	close(): void {
		if (open === this) open = null;
		this.cleanup.abort();
		this.el.remove();
		this.anchor.setAttr("aria-expanded", "false");
	}

	/** Above the button, as the composer sits at the bottom; below when there is more room there. */
	private place(): void {
		const { win } = this.anchor;
		const rect = this.anchor.getBoundingClientRect();
		const above = rect.top - GAP - EDGE;
		const below = win.innerHeight - rect.bottom - GAP - EDGE;
		const up = above >= Math.min(this.el.offsetHeight, below);
		this.el.style.maxHeight = `${Math.max(up ? above : below, 80)}px`;
		if (up) this.el.style.bottom = `${win.innerHeight - rect.top + GAP}px`;
		else this.el.style.top = `${rect.bottom + GAP}px`;
		const left = Math.min(rect.left, win.innerWidth - this.el.offsetWidth - EDGE);
		this.el.style.left = `${Math.max(EDGE, left)}px`;
	}

	private onKeyDown(evt: KeyboardEvent): void {
		const last = this.items.length - 1;
		if (evt.key === "ArrowDown") this.select(this.selected >= last ? 0 : this.selected + 1, true);
		else if (evt.key === "ArrowUp") this.select(this.selected <= 0 ? last : this.selected - 1, true);
		else if (evt.key === "Home") this.select(0, true);
		else if (evt.key === "End") this.select(last, true);
		else if (evt.key === "Enter" || evt.key === " ") this.run(this.selected);
		else if (evt.key === "Escape" || evt.key === "Tab") {
			this.close();
			this.anchor.focus();
		} else return;
		evt.preventDefault();
		evt.stopPropagation();
	}

	private select(index: number, scroll = false): void {
		if (index === this.selected) return;
		this.selected = index;
		this.rows.forEach((row, i) => row.toggleClass("is-selected", i === index));
		if (scroll) this.rows[index]?.scrollIntoView({ block: "nearest" });
	}

	private run(index: number): void {
		const item = this.items[index];
		this.close();
		item?.run();
	}
}
