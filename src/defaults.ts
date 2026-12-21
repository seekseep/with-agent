export interface WithClaudeSettings {
	/** Agent the chat starts with: "claude" or "codex". */
	agentId: string;
	/** Path to node. Empty: search the usual places. */
	nodePath: string;
	/** Path to Claude Code. Empty: search the usual places, or let the adapter use its own. */
	claudePath: string;
	/** Path to Codex. Empty: the one that comes with the ACP adapter. */
	codexPath: string;
}

export const DEFAULT_SETTINGS: WithClaudeSettings = {
	agentId: "claude",
	nodePath: "",
	claudePath: "",
	codexPath: "",
};
