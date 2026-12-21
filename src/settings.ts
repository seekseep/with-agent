import { App, PluginSettingTab, Setting } from "obsidian";
import type WithAgentPlugin from "./main";
import { findClaude, findInPath, findNode } from "./acp/locate";
import { t } from "./i18n";

import type { WithAgentSettings } from "./defaults";

export { DEFAULT_SETTINGS, type WithAgentSettings } from "./defaults";

export class WithAgentSettingTab extends PluginSettingTab {
	constructor(
		app: App,
		private readonly plugin: WithAgentPlugin,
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
					.setPlaceholder(t("auto"))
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
					.setPlaceholder(t("auto"))
					.setValue(settings.claudePath)
					.onChange(async (value) => {
						settings.claudePath = value.trim();
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName("Codex")
			.setDesc(settings.codexPath ? found(settings.codexPath) : t("bundledWithAdapter"))
			.addText((text) =>
				text
					.setPlaceholder(t("bundled"))
					.setValue(settings.codexPath)
					.onChange(async (value) => {
						settings.codexPath = value.trim();
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName("Cursor CLI")
			.setDesc(
				found(
					settings.cursorPath ||
						findInPath(process.platform === "win32" ? ["cursor-agent.cmd", "agent.cmd"] : ["cursor-agent", "agent"]),
				),
			)
			.addText((text) =>
				text
					.setPlaceholder(t("auto"))
					.setValue(settings.cursorPath)
					.onChange(async (value) => {
						settings.cursorPath = value.trim();
						await this.plugin.saveSettings();
					}),
			);
	}
}

function found(path: string | null): string {
	return path ? t("found", { path }) : t("notFound");
}
