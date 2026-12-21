export interface WithAgentSettings {
	/** Agent the chat starts with: "claude", "codex", "gemini" or "cursor". */
	agentId: string;
	/** Path to node. Empty: search the usual places. */
	nodePath: string;
	/** Path to Claude Code. Empty: search the usual places, or let the adapter use its own. */
	claudePath: string;
	/** Path to Codex. Empty: the one that comes with the ACP adapter. */
	codexPath: string;
	/** Path to Cursor's CLI (cursor-agent). Empty: search the usual places. */
	cursorPath: string;
}

export const DEFAULT_SETTINGS: WithAgentSettings = {
	agentId: "claude",
	nodePath: "",
	claudePath: "",
	codexPath: "",
	cursorPath: "",
};
