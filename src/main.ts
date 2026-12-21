import * as obsidian from "obsidian";
import { Plugin, WorkspaceLeaf } from "obsidian";
import { CHAT_VIEW_TYPE, ChatView } from "./ui/ChatView";
import { DEFAULT_SETTINGS, WithAgentSettingTab, type WithAgentSettings } from "./settings";
import { setLanguage, t } from "./i18n";

export default class WithAgentPlugin extends Plugin {
	settings: WithAgentSettings = { ...DEFAULT_SETTINGS };

	async onload(): Promise<void> {
		setLanguage(obsidianLanguage());
		await this.loadSettings();
		this.registerView(CHAT_VIEW_TYPE, (leaf) => new ChatView(leaf, this));
		this.addRibbonIcon("message-circle", t("openWithAgent"), () => void this.openChat());
		this.addCommand({
			id: "open-chat",
			name: t("openChat"),
			callback: () => void this.openChat(),
		});
		this.addSettingTab(new WithAgentSettingTab(this.app, this));
	}

	async openChat(): Promise<void> {
		const { workspace } = this.app;
		let leaf: WorkspaceLeaf | null = workspace.getLeavesOfType(CHAT_VIEW_TYPE)[0] ?? null;
		if (!leaf) {
			leaf = workspace.getRightLeaf(false);
			if (!leaf) return;
			await leaf.setViewState({ type: CHAT_VIEW_TYPE, active: true });
		}
		await workspace.revealLeaf(leaf);
	}

	async loadSettings(): Promise<void> {
		this.settings = { ...DEFAULT_SETTINGS, ...((await this.loadData()) as Partial<WithAgentSettings> | null) };
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}
}

/** Obsidian's display language. getLanguage() exists from Obsidian 1.8; older versions keep it in localStorage. */
function obsidianLanguage(): string {
	const api = obsidian as unknown as { getLanguage?: () => string };
	if (typeof api.getLanguage === "function") return api.getLanguage();
	return window.localStorage.getItem("language") || "en";
}
