// Drives the ACP client without Obsidian: start the agent, send one prompt, print what comes back.
// Usage: npm run smoke -- <folder> "<prompt>" [claude|codex]
import { AgentClient } from "../src/acp/client";
import { getAgent } from "../src/acp/agents";
import { DEFAULT_SETTINGS } from "../src/defaults";

const cwd = process.argv[2] ?? process.cwd();
const text = process.argv[3] ?? "Say hello in one word.";
const agent = getAgent(process.argv[4] ?? "claude");
const client = new AgentClient(agent, { ...DEFAULT_SETTINGS }, cwd, {
	onUpdate: (u) => console.log("update", JSON.stringify(u).slice(0, 300)),
	onPermission: async (r) => {
		console.log("permission", r.toolCall.title, r.options.map((o) => o.kind).join(","));
		const allow = r.options.find((o) => o.kind === "allow_once");
		return allow ? { outcome: "selected", optionId: allow.optionId } : { outcome: "cancelled" };
	},
	onExit: (m) => console.log("exit", m),
});

const started = Date.now();
try {
	await client.start();
	console.log(`started in ${Date.now() - started} ms`);
	console.log("auth", await client.authState(), JSON.stringify(client.signInMethods));
	console.log("stopReason", await client.prompt([{ type: "text", text }]));
} catch (err) {
	console.log("prompt error", err instanceof Error ? err.message : err);
	if (err && typeof err === "object" && "methods" in err) console.log("auth methods", JSON.stringify(err.methods));
	process.exitCode = 1;
}
client.stop();
