import { ButtonComponent, ExtraButtonComponent, setIcon } from "obsidian";
import type { SignInMethod } from "../acp/client";
import { agentText } from "../agentText";
import { t } from "../i18n";

export interface SignInCardOptions {
	agentName: string;
	methods: SignInMethod[];
	/** Command to run in a terminal instead, if the agent has one. */
	hint?: string;
	/** The sign-in was there once and has run out. */
	expired: boolean;
	/** What the agent said, when it says more than that a sign-in is needed. */
	detail?: string;
	/** A message is waiting and will be sent after the sign-in. */
	hasPending: boolean;
	onSignIn(method: SignInMethod): void;
	onCancel(): void;
	/** The user signed in somewhere else, such as a terminal. */
	onRecheck(): void;
}

/** Says that the agent needs a sign-in, and offers the ways to do it. */
export class SignInCard {
	private readonly bodyEl: HTMLElement;
	private linkEl: HTMLElement | null = null;

	constructor(
		readonly el: HTMLElement,
		private readonly options: SignInCardOptions,
	) {
		const title = el.createDiv({ cls: "with-agent-signin-title" });
		setIcon(title.createSpan({ cls: "with-agent-signin-icon" }), "log-in");
		title.createSpan({
			text: t(options.expired ? "signInExpired" : "signInNeeded", { agent: options.agentName }),
		});
		this.bodyEl = el.createDiv({ cls: "with-agent-signin-body" });
		this.showChoices();
	}

	/** The buttons and the command. `problem` says why the last try did not work. */
	showChoices(problem?: string): void {
		const { agentName, methods, hint, detail, hasPending } = this.options;
		this.bodyEl.empty();
		if (problem) this.bodyEl.createDiv({ cls: "with-agent-signin-problem", text: problem });
		else if (detail) this.bodyEl.createDiv({ cls: "with-agent-note", text: detail });

		if (methods.length > 0) {
			this.bodyEl.createDiv({ text: t("signInWithButton") });
			const buttons = this.bodyEl.createDiv({ cls: "with-agent-signin-buttons" });
			methods.forEach((method, index) => {
				const button = new ButtonComponent(buttons)
					.setButtonText(agentText(method.name))
					.onClick(() => this.options.onSignIn(method));
				if (index === 0) button.setCta();
			});
		}
		if (hint) {
			this.bodyEl.createDiv({ text: t(methods.length > 0 ? "signInOrCommand" : "signInWithCommand") });
			const row = this.bodyEl.createDiv({ cls: "with-agent-signin-command" });
			row.createEl("code", { text: hint });
			const copy = new ExtraButtonComponent(row).setIcon("copy").setTooltip(t("copy"));
			copy.onClick(() => void navigator.clipboard.writeText(hint).then(() => copy.setIcon("check")));
		} else if (methods.length === 0) {
			this.bodyEl.createDiv({ text: t("signInElsewhere", { agent: agentName }) });
		}
		const footer = this.bodyEl.createDiv({ cls: "with-agent-signin-buttons" });
		new ButtonComponent(footer).setButtonText(t("signInRecheck")).onClick(() => this.options.onRecheck());
		if (hasPending) this.bodyEl.createDiv({ cls: "with-agent-note", text: t("signInPending") });
	}

	/** The browser is open and the sign-in is not done yet. */
	showWaiting(): void {
		this.bodyEl.empty();
		this.bodyEl.createDiv({ text: t("signInWaiting") });
		const buttons = this.bodyEl.createDiv({ cls: "with-agent-signin-buttons" });
		new ButtonComponent(buttons).setButtonText(t("cancel")).onClick(() => this.options.onCancel());
	}

	/** The address of the sign-in page, for when the browser did not come up. */
	showLink(url: string): void {
		this.linkEl?.remove();
		this.linkEl = this.bodyEl.createDiv({ cls: "with-agent-note with-agent-signin-link" });
		this.linkEl.createSpan({ text: t("signInNoBrowser") });
		this.linkEl.createEl("a", { text: t("signInOpenPage"), href: url, cls: "external-link" });
		const copy = new ExtraButtonComponent(this.linkEl).setIcon("copy").setTooltip(t("copyLink"));
		copy.onClick(() => void navigator.clipboard.writeText(url).then(() => copy.setIcon("check")));
	}

	showChecking(): void {
		this.bodyEl.empty();
		this.bodyEl.createDiv({ cls: "with-agent-note", text: t("signInChecking") });
	}
}
