import { findClaude } from "./locate";
import type { WithClaudeSettings } from "../settings";

/** An ACP agent that is started with npx from its npm package. */
export interface AgentDefinition {
	id: string;
	name: string;
	/** npm package and pinned version of the ACP adapter. */
	packageSpec: string;
	/** Extra environment for the adapter, or an error message the user can act on. */
	env(settings: WithClaudeSettings): { env: Record<string, string> } | { error: string };
}

export const CLAUDE_AGENT: AgentDefinition = {
	id: "claude",
	name: "Claude",
	packageSpec: "@agentclientprotocol/claude-agent-acp@0.118.1",
	env(settings) {
		// Use the Claude Code the user installed and signed in to, when there is one.
		const claude = findClaude(settings.claudePath);
		if (settings.claudePath && !claude) {
			return { error: `Claude Code not found at ${settings.claudePath}` };
		}
		const env: Record<string, string> = {};
		if (claude) env.CLAUDE_CODE_EXECUTABLE = claude;
		return { env };
	},
};

export const CODEX_AGENT: AgentDefinition = {
	id: "codex",
	name: "Codex",
	// The package brings its own Codex CLI.
	packageSpec: "@agentclientprotocol/codex-acp@2.16.1",
	env(settings) {
		const env: Record<string, string> = {};
		if (settings.codexPath) env.CODEX_PATH = settings.codexPath;
		return { env };
	},
};

export const AGENTS: AgentDefinition[] = [CLAUDE_AGENT, CODEX_AGENT];

export function getAgent(id: string): AgentDefinition {
	return AGENTS.find((a) => a.id === id) ?? CLAUDE_AGENT;
}
