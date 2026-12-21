import type { WithAgentSettings } from "../defaults";

/** Programs the user installs for an agent, with what they are called and how to install them. */
export interface Program {
	/** Setting that holds its path. */
	key: "claudeAcpPath" | "codexAcpPath" | "geminiPath";
	/** Command name on PATH. */
	command: string;
	name: string;
	/** The npm package, at the version the plugin was tested with. */
	install: string;
}

export const CLAUDE_ACP: Program = {
	key: "claudeAcpPath",
	command: "claude-agent-acp",
	name: "Claude Agent ACP",
	install: "npm install -g @agentclientprotocol/claude-agent-acp@0.118.1",
};

export const CODEX_ACP: Program = {
	key: "codexAcpPath",
	command: "codex-acp",
	name: "Codex ACP",
	install: "npm install -g @agentclientprotocol/codex-acp@2.16.1",
};

export const GEMINI_CLI: Program = {
	key: "geminiPath",
	command: "gemini",
	name: "Gemini CLI",
	install: "npm install -g @google/gemini-cli@0.74.1",
};

export const PROGRAMS: Program[] = [CLAUDE_ACP, CODEX_ACP, GEMINI_CLI];

export function configuredPath(settings: WithAgentSettings, program: Program): string {
	return settings[program.key];
}
