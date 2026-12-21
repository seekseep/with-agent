import { Plugin, WorkspaceLeaf } from "obsidian";
import { CHAT_VIEW_TYPE, ChatView } from "./ui/ChatView";
import { DEFAULT_SETTINGS, WithClaudeSettingTab, type WithClaudeSettings } from "./settings";

export default class WithClaudePlugin extends Plugin {
	settings: WithClaudeSettings = { ...DEFAULT_SETTINGS };

	async onload(): Promise<void> {
		await this.loadSettings();
		this.registerView(CHAT_VIEW_TYPE, (leaf) => new ChatView(leaf, this));
		this.addRibbonIcon("message-circle", "Open with Claude", () => void this.openChat());
		this.addCommand({
			id: "open-chat",
			name: "Open chat",
			callback: () => void this.openChat(),
		});
		this.addSettingTab(new WithClaudeSettingTab(this.app, this));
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
		this.settings = { ...DEFAULT_SETTINGS, ...((await this.loadData()) as Partial<WithClaudeSettings> | null) };
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}
}
