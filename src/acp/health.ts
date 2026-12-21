import { execFileSync } from "child_process";
import type { WithAgentSettings } from "../defaults";
import { findClaude, findInPath, findNode, findProgram } from "./locate";
import { CLAUDE_ACP, CODEX_ACP, GEMINI_CLI, type Program } from "./programs";

/** The oldest Node.js the adapters run on (claude-agent-acp needs 22). */
export const MIN_NODE_MAJOR = 22;

export type PrerequisiteId = "node" | "claude" | "claudeAcp" | "codexAcp" | "gemini" | "cursor";

/** The npm-installed program behind a prerequisite, if it is one. */
export const PROGRAM_OF: Partial<Record<PrerequisiteId, Program>> = {
	claudeAcp: CLAUDE_ACP,
	codexAcp: CODEX_ACP,
	gemini: GEMINI_CLI,
};

export interface PrerequisiteResult {
	id: PrerequisiteId;
	ok: boolean;
	/** The path and version found, or why it is not usable. */
	detail: string | null;
	/** "missing" when nothing was found, "old" when the version is too old, "wrongPath" when the set path is not there. */
	problem?: "missing" | "old" | "wrongPath";
}

/** What an agent needs on this computer before it can start. Sign-in and connection are checked by talking to it. */
export function prerequisitesOf(agentId: string): PrerequisiteId[] {
	switch (agentId) {
		case "claude":
			return ["node", "claude", "claudeAcp"];
		case "codex":
			return ["node", "codexAcp"];
		case "gemini":
			return ["node", "gemini"];
		case "cursor":
			return ["cursor"];
		default:
			return ["node"];
	}
}

export function checkPrerequisite(id: PrerequisiteId, settings: WithAgentSettings): PrerequisiteResult {
	switch (id) {
		case "node":
			return checkNode(settings);
		case "claude": {
			const path = findClaude(settings.claudePath);
			if (path) return { id, ok: true, detail: path };
			return { id, ok: false, detail: settings.claudePath || null, problem: settings.claudePath ? "wrongPath" : "missing" };
		}
		case "claudeAcp":
		case "codexAcp":
		case "gemini": {
			const program = PROGRAM_OF[id] as Program;
			const configured = settings[program.key];
			const path = findProgram(configured, program.command);
			if (path) return { id, ok: true, detail: path };
			return { id, ok: false, detail: configured || null, problem: configured ? "wrongPath" : "missing" };
		}
		case "cursor": {
			const names = process.platform === "win32" ? ["cursor-agent.cmd", "agent.cmd", "cursor-agent.exe"] : ["cursor-agent", "agent"];
			const path = settings.cursorPath || findInPath(names);
			if (path) return { id, ok: true, detail: path };
			return { id, ok: false, detail: null, problem: "missing" };
		}
	}
}

function checkNode(settings: WithAgentSettings): PrerequisiteResult {
	const path = findNode(settings.nodePath);
	if (!path) {
		return { id: "node", ok: false, detail: settings.nodePath || null, problem: settings.nodePath ? "wrongPath" : "missing" };
	}
	const version = nodeVersion(path);
	const major = version ? parseInt(version.replace(/^v/, ""), 10) : NaN;
	if (!Number.isNaN(major) && major < MIN_NODE_MAJOR) {
		return { id: "node", ok: false, detail: `${version} (${path})`, problem: "old" };
	}
	return { id: "node", ok: true, detail: version ? `${version} (${path})` : path };
}

function nodeVersion(path: string): string | null {
	try {
		return execFileSync(path, ["--version"], { encoding: "utf8", timeout: 5000 }).trim() || null;
	} catch {
		return null;
	}
}
