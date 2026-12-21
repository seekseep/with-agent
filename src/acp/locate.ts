import { execFileSync } from "child_process";
import { closeSync, openSync, readSync, readdirSync, realpathSync, statSync } from "fs";
import { homedir } from "os";
import { delimiter, join } from "path";

const isWindows = process.platform === "win32";

function isFile(path: string): boolean {
	try {
		return statSync(path).isFile();
	} catch {
		return false;
	}
}

function compareVersionsDesc(a: string, b: string): number {
	const pa = a.replace(/^v/, "").split(".").map((n) => parseInt(n, 10) || 0);
	const pb = b.replace(/^v/, "").split(".").map((n) => parseInt(n, 10) || 0);
	for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
		const d = (pb[i] ?? 0) - (pa[i] ?? 0);
		if (d !== 0) return d;
	}
	return 0;
}

/** Version folders such as ~/.nvm/versions/node/v22.1.0, newest first. */
function versionDirs(root: string): string[] {
	try {
		return readdirSync(root)
			.filter((name) => /^v?\d/.test(name))
			.sort(compareVersionsDesc)
			.map((name) => join(root, name));
	} catch {
		return [];
	}
}

/**
 * Obsidian started from the Dock or Start menu does not get the PATH of the
 * user's shell, so the usual install places are searched as well.
 */
function candidateDirs(): string[] {
	const home = homedir();
	const dirs = (process.env.PATH ?? "").split(delimiter).filter(Boolean);
	if (isWindows) {
		const appData = process.env.APPDATA ?? join(home, "AppData", "Roaming");
		const localAppData = process.env.LOCALAPPDATA ?? join(home, "AppData", "Local");
		dirs.push(
			join(home, ".local", "bin"),
			join(appData, "npm"),
			join(process.env.ProgramFiles ?? "C:\\Program Files", "nodejs"),
			join(localAppData, "Volta", "bin"),
			...versionDirs(join(appData, "nvm")),
			...versionDirs(join(localAppData, "fnm_multishells")),
		);
	} else {
		dirs.push(
			join(home, ".local", "bin"),
			"/opt/homebrew/bin",
			"/usr/local/bin",
			"/usr/bin",
			join(home, ".volta", "bin"),
			...versionDirs(join(home, ".nvm", "versions", "node")).map((d) => join(d, "bin")),
			...versionDirs(join(home, ".local", "share", "fnm", "node-versions")).map((d) =>
				join(d, "installation", "bin"),
			),
		);
	}
	return Array.from(new Set(dirs));
}

export function findInPath(names: string[]): string | null {
	return findInDirs(names) ?? (isWindows ? null : findWithLoginShell(names[0] ?? ""));
}

function findInDirs(names: string[]): string | null {
	for (const dir of candidateDirs()) {
		for (const name of names) {
			const path = join(dir, name);
			if (isFile(path)) return path;
		}
	}
	return null;
}

/** Ask the login shell, which loads nvm and friends. macOS and Linux only. */
function findWithLoginShell(command: string): string | null {
	if (isWindows) return null;
	const shell = process.env.SHELL || "/bin/zsh";
	try {
		const out = execFileSync(shell, ["-ilc", `command -v ${command}`], {
			encoding: "utf8",
			timeout: 5000,
			stdio: ["ignore", "pipe", "ignore"],
		});
		const line = out.trim().split("\n").pop()?.trim();
		return line && isFile(line) ? line : null;
	} catch {
		return null;
	}
}

export function findNode(configured: string): string | null {
	if (configured) return isFile(configured) ? configured : null;
	return findInDirs(isWindows ? ["node.exe"] : ["node"]) ?? findWithLoginShell("node");
}

export function findClaude(configured: string): string | null {
	if (configured) return isFile(configured) ? configured : null;
	return (
		findInDirs(isWindows ? ["claude.exe", "claude.cmd"] : ["claude"]) ?? findWithLoginShell("claude")
	);
}


/** A program the user installed, such as an ACP adapter from npm: the set path, or a search of the usual places. */
export function findProgram(configured: string, name: string): string | null {
	if (configured) return isFile(configured) ? configured : null;
	return findInPath(isWindows ? [`${name}.cmd`, `${name}.exe`, name] : [name]);
}

/**
 * The JavaScript file behind an npm command on macOS and Linux, so it can be run with the node that was found:
 * Obsidian started from the Dock has no PATH in which "#!/usr/bin/env node" would find node. Null otherwise.
 */
export function nodeScriptOf(path: string): string | null {
	if (isWindows) return null;
	try {
		const real = realpathSync(path);
		if (/\.(c|m)?js$/.test(real)) return real;
		const fd = openSync(real, "r");
		try {
			const head = Buffer.alloc(64);
			const read = readSync(fd, head, 0, 64, 0);
			return /^#!.*\bnode\b/.test(head.subarray(0, read).toString("utf8")) ? real : null;
		} finally {
			closeSync(fd);
		}
	} catch {
		return null;
	}
}
