// A small ACP agent for the tests. FAKE_STATE is a file that exists once "signed in".
import { spawnSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";

const state = process.env.FAKE_STATE;
if (process.argv.includes("login")) {
	if (process.env.FAKE_LOGIN === "fail") {
		console.log("open https://example.com/secret");
		console.log("Login failed: no access");
		process.exit(1);
	}
	if (process.env.FAKE_LOGIN === "hang") setInterval(() => undefined, 1000);
	else {
		writeFileSync(state, "");
		process.exit(0);
	}
} else {
	const signedIn = () => existsSync(state);
	const reply = {
		initialize: (p) => ({
			protocolVersion: p.protocolVersion,
			agentCapabilities: { auth: { status: {} } },
			authMethods: [
				...(p.clientCapabilities.auth?.terminal ? [{ id: "login", name: "Log in", type: "terminal", args: ["login"] }] : []),
				{ id: "browser", name: "Browser" },
				{ id: "key", name: "Use an API key" },
			],
		}),
		"auth/status": () => ({ state: signedIn() ? "authenticated" : "unauthenticated" }),
		authenticate: () => {
			spawnSync(process.platform === "darwin" ? "open" : "xdg-open", ["https://example.com/login?a=1&b=2"]);
			writeFileSync(state, "");
			return {};
		},
		"session/new": () => ({ sessionId: "s1" }),
		"session/prompt": () => (signedIn() ? { stopReason: "end_turn" } : null),
	};
	createInterface({ input: process.stdin }).on("line", (line) => {
		const { id, method, params } = JSON.parse(line);
		if (id === undefined) return;
		const result = reply[method]?.(params);
		const error = process.env.FAKE_ERROR
			? { code: -32603, message: process.env.FAKE_ERROR }
			: { code: -32000, message: "Authentication required" };
		console.log(JSON.stringify({ jsonrpc: "2.0", id, ...(result ? { result } : { error }) }));
	});
}
