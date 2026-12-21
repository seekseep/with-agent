import { ButtonComponent, setIcon } from "obsidian";
import { t } from "../i18n";

export type HealthState = "waiting" | "running" | "ok" | "fail" | "skipped";

export interface HealthAction {
	text: string;
	/** A web page to open, shown as a link. */
	href?: string;
	onClick?: () => void;
}

interface Row {
	el: HTMLElement;
	iconEl: HTMLElement;
	detailEl: HTMLElement;
	actionsEl: HTMLElement;
	state: HealthState;
}

const ICONS: Record<HealthState, string> = {
	waiting: "circle",
	running: "loader",
	ok: "check-circle-2",
	fail: "x-circle",
	skipped: "minus-circle",
};

/** A to-do list of what the chosen agent needs, with a way to fix each missing item. */
export class HealthCard {
	private readonly rows = new Map<string, Row>();
	private readonly listEl: HTMLElement;
	private readonly footerEl: HTMLElement;

	constructor(
		readonly el: HTMLElement,
		agentName: string,
		items: { id: string; label: string }[],
		private readonly onRecheck: () => void,
	) {
		el.createDiv({ cls: "with-agent-health-title", text: t("healthTitle", { agent: agentName }) });
		this.listEl = el.createDiv({ cls: "with-agent-health-list" });
		for (const item of items) {
			const rowEl = this.listEl.createDiv({ cls: "with-agent-health-row" });
			const iconEl = rowEl.createSpan({ cls: "with-agent-health-icon" });
			const body = rowEl.createDiv({ cls: "with-agent-health-body" });
			body.createDiv({ cls: "with-agent-health-label", text: item.label });
			const detailEl = body.createDiv({ cls: "with-agent-health-detail" });
			const actionsEl = body.createDiv({ cls: "with-agent-health-actions" });
			const row = { el: rowEl, iconEl, detailEl, actionsEl, state: "waiting" as HealthState };
			this.rows.set(item.id, row);
			this.paint(row);
		}
		this.footerEl = el.createDiv({ cls: "with-agent-health-footer" });
	}

	set(id: string, state: HealthState, detail?: string | null, actions: HealthAction[] = []): void {
		const row = this.rows.get(id);
		if (!row) return;
		row.state = state;
		row.detailEl.setText(detail ?? "");
		row.actionsEl.empty();
		for (const action of actions) {
			if (action.href) {
				row.actionsEl.createEl("a", { text: action.text, href: action.href, cls: "external-link" });
			} else if (action.onClick) {
				new ButtonComponent(row.actionsEl).setButtonText(action.text).onClick(action.onClick);
			}
		}
		this.paint(row);
		this.updateFooter();
	}

	/** Marks every item not yet checked as not checked, because an earlier one failed. */
	skipRest(): void {
		for (const [id, row] of this.rows) {
			if (row.state === "waiting" || row.state === "running") this.set(id, "skipped", t("healthSkipped"));
		}
	}

	get allOk(): boolean {
		return Array.from(this.rows.values()).every((row) => row.state === "ok");
	}

	private paint(row: Row): void {
		row.el.dataset.state = row.state;
		row.iconEl.empty();
		setIcon(row.iconEl, ICONS[row.state]);
	}

	private updateFooter(): void {
		this.footerEl.empty();
		const failed = Array.from(this.rows.values()).some((row) => row.state === "fail");
		if (!failed) return;
		new ButtonComponent(this.footerEl).setButtonText(t("healthRecheck")).onClick(() => this.onRecheck());
	}
}
