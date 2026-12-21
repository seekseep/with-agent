import { delimiter, dirname } from "path";
import { findClaude, findInPath, findNode, findNpxCli } from "./locate";
import type { WithAgentSettings } from "../defaults";
import { t } from "../i18n";

/** How to start an agent's ACP server, or what is missing. */
export type Launch =
	| { command: string; args: string[]; env: Record<string, string>; shell?: boolean }
	| { error: string };

export interface AgentDefinition {
	id: string;
	name: string;
	launch(settings: WithAgentSettings): Launch;
	/** The agent's login commands open the browser and finish without typing, so a button can run them. */
	signInCommands?: boolean;
	/** What to run in a terminal to sign in, when the buttons are missing or fail. */
	signInHint?: string;
}

/** Runs an npm package with npx, using node directly so that no shell is needed. */
function npxLaunch(settings: WithAgentSettings, packageSpec: string, args: string[], env: Record<string, string> = {}): Launch {
	const node = findNode(settings.nodePath);
	if (!node) {
		return {
			error: settings.nodePath
				? t("nodeNotAt", { path: settings.nodePath })
				: t("nodeMissing"),
		};
	}
	const npxCli = findNpxCli(node);
	if (!npxCli) return { error: t("npxMissing", { path: node }) };
	return {
		command: node,
		args: [npxCli, "--yes", packageSpec, ...args],
		// The package and npx find node through PATH, so the folder of the node we found comes first.
		env: { ...env, PATH: [dirname(node), process.env.PATH ?? ""].filter(Boolean).join(delimiter) },
	};
}

export const CLAUDE_AGENT: AgentDefinition = {
	id: "claude",
	name: "Claude",
	signInCommands: true,
	signInHint: "claude auth login",
	launch(settings) {
		// Use the Claude Code the user installed and signed in to, when there is one.
		const claude = findClaude(settings.claudePath);
		if (settings.claudePath && !claude) return { error: t("claudeNotAt", { path: settings.claudePath }) };
		const env: Record<string, string> = {};
		if (claude) env.CLAUDE_CODE_EXECUTABLE = claude;
		return npxLaunch(settings, "@agentclientprotocol/claude-agent-acp@0.118.1", [], env);
	},
};

export const CODEX_AGENT: AgentDefinition = {
	id: "codex",
	name: "Codex",
	launch(settings) {
		// The package brings its own Codex CLI.
		const env: Record<string, string> = {};
		if (settings.codexPath) env.CODEX_PATH = settings.codexPath;
		return npxLaunch(settings, "@agentclientprotocol/codex-acp@2.16.1", [], env);
	},
};

export const GEMINI_AGENT: AgentDefinition = {
	id: "gemini",
	name: "Gemini",
	launch(settings) {
		// Gemini CLI speaks ACP itself.
		return npxLaunch(settings, "@google/gemini-cli@0.74.1", ["--acp"]);
	},
};

export const CURSOR_AGENT: AgentDefinition = {
	id: "cursor",
	name: "Cursor",
	signInHint: "cursor-agent login",
	launch(settings) {
		// Cursor's CLI is not on npm; it is installed with Cursor's installer and speaks ACP itself.
		const isWindows = process.platform === "win32";
		const names = isWindows ? ["cursor-agent.cmd", "agent.cmd", "cursor-agent.exe"] : ["cursor-agent", "agent"];
		const command = settings.cursorPath || findInPath(names);
		if (!command) {
			return {
				error: t("cursorMissing"),
			};
		}
		// .cmd files can only be started through the shell on Windows.
		return { command, args: ["acp"], env: {}, shell: /\.(cmd|bat)$/i.test(command) };
	},
};

export const AGENTS: AgentDefinition[] = [CLAUDE_AGENT, CODEX_AGENT, GEMINI_AGENT, CURSOR_AGENT];

export function getAgent(id: string): AgentDefinition {
	return AGENTS.find((a) => a.id === id) ?? CLAUDE_AGENT;
}
