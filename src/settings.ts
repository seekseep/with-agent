import { App, PluginSettingTab, Setting } from "obsidian";
import type WithClaudePlugin from "./main";
import { findClaude, findNode } from "./acp/locate";

export interface WithClaudeSettings {
	/** Path to node. Empty: search the usual places. */
	nodePath: string;
	/** Path to Claude Code. Empty: search the usual places, or let the adapter use its own. */
	claudePath: string;
}

export const DEFAULT_SETTINGS: WithClaudeSettings = {
	nodePath: "",
	claudePath: "",
};

export class WithClaudeSettingTab extends PluginSettingTab {
	constructor(
		app: App,
		private readonly plugin: WithClaudePlugin,
	) {
		super(app, plugin);
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();
		const settings = this.plugin.settings;

		new Setting(containerEl)
			.setName("Node.js")
			.setDesc(found(findNode(settings.nodePath)))
			.addText((text) =>
				text
					.setPlaceholder("Auto")
					.setValue(settings.nodePath)
					.onChange(async (value) => {
						settings.nodePath = value.trim();
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName("Claude Code")
			.setDesc(found(findClaude(settings.claudePath)))
			.addText((text) =>
				text
					.setPlaceholder("Auto")
					.setValue(settings.claudePath)
					.onChange(async (value) => {
						settings.claudePath = value.trim();
						await this.plugin.saveSettings();
					}),
			);
	}
}

function found(path: string | null): string {
	return path ? `Found: ${path}` : "Not found";
}
