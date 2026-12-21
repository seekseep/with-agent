import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

const POLL = 250;

/**
 * Agents open the browser for a sign-in with the system's `open` (macOS) or `xdg-open` (Linux) and tell nobody
 * the address. A script of the same name goes first in their PATH: it hands everything on to the real command,
 * and notes web addresses, and whether the command failed, while a sign-in is running.
 */
const SCRIPT = `#!/bin/sh
dir=$(cd "$(dirname "$0")" && pwd)
name=$(basename "$0")
real=
IFS=:
for d in $PATH:/usr/bin:/usr/local/bin; do
  if [ "$d" != "$dir" ] && [ -x "$d/$name" ]; then real="$d/$name"; break; fi
done
unset IFS
code=127
if [ -n "$real" ]; then "$real" "$@"; code=$?; fi
if [ -f "$dir/log" ]; then
  for a in "$@"; do
    case "$a" in https://*) printf '%s %s\\n' "$code" "$a" >> "$dir/log";; esac
  done
fi
exit $code
`;

export class BrowserWatch {
	/** Goes first in the agent's PATH. Null where there is no such command to stand in for. */
	readonly dir: string | null = null;
	private read: (() => void) | null = null;
	private timer: ReturnType<typeof setInterval> | null = null;

	constructor() {
		const name = process.platform === "darwin" ? "open" : process.platform === "linux" ? "xdg-open" : null;
		if (!name) return;
		try {
			this.dir = mkdtempSync(join(tmpdir(), "with-agent-"));
			writeFileSync(join(this.dir, name), SCRIPT);
			chmodSync(join(this.dir, name), 0o700);
		} catch {
			this.dir = null;
		}
	}

	/** Reports each address the agent opens until `stop`. `opened` is false when the browser did not start. */
	start(onUrl: (url: string, opened: boolean) => void): void {
		this.stop();
		if (!this.dir) return;
		const log = join(this.dir, "log");
		let seen = 0;
		try {
			writeFileSync(log, "", { mode: 0o600 });
		} catch {
			return;
		}
		this.read = () => {
			let lines: string[];
			try {
				lines = readFileSync(log, "utf8").split("\n").slice(0, -1);
			} catch {
				return;
			}
			const fresh = lines.slice(seen);
			seen = lines.length;
			for (const line of fresh) {
				const space = line.indexOf(" ");
				onUrl(line.slice(space + 1), line.slice(0, space) === "0");
			}
		};
		this.timer = setInterval(this.read, POLL);
	}

	stop(): void {
		if (this.timer) clearInterval(this.timer);
		this.timer = null;
		this.read?.();
		this.read = null;
		if (this.dir) rmSync(join(this.dir, "log"), { force: true });
	}

	dispose(): void {
		this.stop();
		if (this.dir) rmSync(this.dir, { recursive: true, force: true });
	}
}
