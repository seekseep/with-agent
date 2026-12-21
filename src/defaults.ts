export interface WithAgentSettings {
	/** Agent the chat starts with: "claude", "codex", "gemini" or "cursor". */
	agentId: string;
	/** Path to node. Empty: search the usual places. */
	nodePath: string;
	/** Path to Claude Code. Empty: search the usual places, or let the adapter use its own. */
	claudePath: string;
	/** Path to Codex. Empty: the one that comes with the ACP adapter. */
	codexPath: string;
	/** Paths to the ACP adapters and Gemini CLI the user installed with npm. Empty: search the usual places. */
	claudeAcpPath: string;
	codexAcpPath: string;
	geminiPath: string;
	/** Path to Cursor's CLI (cursor-agent). Empty: search the usual places. */
	cursorPath: string;
	/** Archived conversations, as "agentId:sessionId". The agents cannot archive, so the plugin keeps the list. */
	archivedSessions: string[];
}

export const DEFAULT_SETTINGS: WithAgentSettings = {
	agentId: "claude",
	nodePath: "",
	claudePath: "",
	codexPath: "",
	claudeAcpPath: "",
	codexAcpPath: "",
	geminiPath: "",
	cursorPath: "",
	archivedSessions: [],
};
