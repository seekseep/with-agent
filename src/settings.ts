import { App, PluginSettingTab, Setting, type SettingDefinitionItem } from "obsidian";
import type WithAgentPlugin from "./main";
import { findClaude, findInPath, findNode, findProgram } from "./acp/locate";
import { CLAUDE_ACP, CODEX_ACP, GEMINI_CLI, type Program } from "./acp/programs";
import { t } from "./i18n";

import type { WithAgentSettings } from "./defaults";

export { DEFAULT_SETTINGS, type WithAgentSettings } from "./defaults";

type PathKey = "nodePath" | "claudePath" | "codexPath" | "cursorPath" | Program["key"];

interface PathSetting {
	key: PathKey;
	name: string;
	/** Texts are keys: this list is made before the language is known. */
	placeholder: "auto" | "bundled";
	/** Where to get it when it is missing. */
	installUrl?: string;
	/** The command that installs it, when it comes from npm. */
	installCommand?: string;
	/** The path that would be used now, or null when nothing is found. */
	resolve(settings: WithAgentSettings): string | null;
	/** Shown when nothing is set and nothing is needed, as for the Codex bundled with the adapter. */
	optionalNote?: "bundledWithAdapter";
}

const CURSOR_NAMES = process.platform === "win32" ? ["cursor-agent.cmd", "agent.cmd"] : ["cursor-agent", "agent"];

function programSetting(program: Program): PathSetting {
	return {
		key: program.key,
		name: program.name,
		placeholder: "auto",
		installCommand: program.install,
		resolve: (s) => findProgram(s[program.key], program.command),
	};
}

const PATH_SETTINGS: PathSetting[] = [
	{
		key: "nodePath",
		name: "Node.js",
		placeholder: "auto",
		installUrl: "https://nodejs.org/",
		resolve: (s) => findNode(s.nodePath),
	},
	{
		key: "claudePath",
		name: "Claude Code",
		placeholder: "auto",
		installUrl: "https://code.claude.com/docs/en/setup",
		resolve: (s) => findClaude(s.claudePath),
	},
	programSetting(CLAUDE_ACP),
	programSetting(CODEX_ACP),
	{
		key: "codexPath",
		name: "Codex",
		placeholder: "bundled",
		resolve: (s) => s.codexPath || null,
		optionalNote: "bundledWithAdapter",
	},
	programSetting(GEMINI_CLI),
	{
		key: "cursorPath",
		name: "Cursor CLI",
		placeholder: "auto",
		installUrl: "https://cursor.com/docs/cli/installation",
		resolve: (s) => s.cursorPath || findInPath(CURSOR_NAMES),
	},
];

export class WithAgentSettingTab extends PluginSettingTab {
	constructor(
		app: App,
		private readonly plugin: WithAgentPlugin,
	) {
		super(app, plugin);
	}

	/** Declared settings show up in Obsidian's settings search. Each path row is drawn by `renderPathSetting`. */
	getSettingDefinitions(): SettingDefinitionItem[] {
		return PATH_SETTINGS.map((item) => ({
			name: item.name,
			id: item.key,
			aliases: [t("pathAlias")],
			render: (setting: Setting) => this.renderPathSetting(setting, item),
		}));
	}

	/** A path setting laid out full width: the status with an install link, then the path and a "Choose…" button. */
	private renderPathSetting(setting: Setting, item: PathSetting): void {
		const settings = this.plugin.settings;
		setting.setName(item.name).setClass("with-agent-path-setting");
		const renderStatus = () => {
			setting.descEl.empty();
			const path = item.resolve(settings);
			if (path) {
				setting.descEl.appendText(t("found", { path }));
			} else if (!settings[item.key] && item.optionalNote) {
				setting.descEl.appendText(t(item.optionalNote));
			} else {
				setting.descEl.createSpan({ cls: "with-agent-missing", text: t("notFound") });
				if (item.installCommand) {
					setting.descEl.appendText(" ");
					setting.descEl.appendText(t("healthInstallWith", { install: "" }));
					setting.descEl.createEl("code", { text: item.installCommand });
				}
				if (item.installUrl) {
					setting.descEl.appendText(" ");
					setting.descEl.appendText(t("installFrom"));
					setting.descEl.createEl("a", { text: item.installUrl, href: item.installUrl });
				}
			}
		};

		let input: HTMLInputElement | null = null;
		const save = async (value: string) => {
			settings[item.key] = value.trim();
			await this.plugin.saveSettings();
			renderStatus();
		};
		setting.addText((text) => {
			input = text.inputEl;
			text.setPlaceholder(t(item.placeholder)).setValue(settings[item.key]);
			text.inputEl.addEventListener("change", () => void save(text.getValue()));
		});
		setting.addButton((button) =>
			button.setButtonText(t("choose")).onClick(async () => {
				const path = await chooseFile(item.name);
				if (!path || !input) return;
				input.value = path;
				await save(path);
			}),
		);
		renderStatus();
	}
}

interface Electron {
	remote?: { dialog: { showOpenDialog(opts: object): Promise<{ canceled: boolean; filePaths: string[] }> } };
	webUtils?: { getPathForFile(file: File): string };
}

/** Opens the system's file dialog (Finder, Explorer). Returns null when cancelled. */
async function chooseFile(title: string): Promise<string | null> {
	let electron: Electron = {};
	try {
		electron = (window as unknown as { require(id: string): Electron }).require("electron");
	} catch {
		// Not in Electron: fall back to the file input below.
	}
	const dialog = electron.remote?.dialog;
	if (dialog) {
		const result = await dialog.showOpenDialog({
			title,
			properties: ["openFile", "showHiddenFiles", "treatPackageAsDirectory"],
		});
		return result.canceled ? null : (result.filePaths[0] ?? null);
	}
	// Without the dialog API, a file input still opens the same system dialog.
	return new Promise((resolve) => {
		const input = createEl("input", { type: "file" });
		input.addEventListener("change", () => {
			const file = input.files?.[0];
			if (!file) return resolve(null);
			resolve(electron.webUtils?.getPathForFile(file) ?? (file as File & { path?: string }).path ?? null);
		});
		input.click();
	});
}
