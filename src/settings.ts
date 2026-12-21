import { App, PluginSettingTab, Setting } from "obsidian";
import type WithClaudePlugin from "./main";
import { findClaude, findNode } from "./acp/locate";

import type { WithClaudeSettings } from "./defaults";

export { DEFAULT_SETTINGS, type WithClaudeSettings } from "./defaults";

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

		new Setting(containerEl)
			.setName("Codex")
			.setDesc(settings.codexPath ? found(settings.codexPath) : "Bundled with the adapter")
			.addText((text) =>
				text
					.setPlaceholder("Bundled")
					.setValue(settings.codexPath)
					.onChange(async (value) => {
						settings.codexPath = value.trim();
						await this.plugin.saveSettings();
					}),
			);
	}
}

function found(path: string | null): string {
	return path ? `Found: ${path}` : "Not found";
}
