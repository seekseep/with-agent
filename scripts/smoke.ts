// Drives the ACP client without Obsidian: start the agent, send one prompt, print what comes back.
// Usage: npm run smoke -- <folder> "<prompt>"
import { AgentClient } from "../src/acp/client";
import { CLAUDE_AGENT } from "../src/acp/agents";

const cwd = process.argv[2] ?? process.cwd();
const text = process.argv[3] ?? "Say hello in one word.";
const client = new AgentClient(CLAUDE_AGENT, { nodePath: "", claudePath: "" }, cwd, {
	onUpdate: (u) => console.log("update", JSON.stringify(u).slice(0, 300)),
	onPermission: async (r) => {
		console.log("permission", r.toolCall.title, r.options.map((o) => o.kind).join(","));
		const allow = r.options.find((o) => o.kind === "allow_once");
		return allow ? { outcome: "selected", optionId: allow.optionId } : { outcome: "cancelled" };
	},
	onExit: (m) => console.log("exit", m),
});

const started = Date.now();
await client.start();
console.log(`started in ${Date.now() - started} ms`);
try {
	console.log("stopReason", await client.prompt(text));
} catch (err) {
	console.log("prompt error", err instanceof Error ? err.message : err);
	process.exitCode = 1;
}
client.stop();
