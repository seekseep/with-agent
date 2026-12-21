import { spawn, type ChildProcessWithoutNullStreams } from "child_process";
import { delimiter, dirname } from "path";
import * as acp from "@agentclientprotocol/sdk";
import type { AgentDefinition } from "./agents";
import { findNode, findNpxCli } from "./locate";
import type { WithAgentSettings } from "../defaults";

export type PermissionHandler = (
	request: acp.RequestPermissionRequest,
) => Promise<acp.RequestPermissionOutcome>;

export interface AgentClientEvents {
	onUpdate(update: acp.SessionUpdate): void;
	onPermission: PermissionHandler;
	onExit(message: string | null): void;
	onConfig?(options: acp.SessionConfigOption[]): void;
}

const STDERR_KEEP = 4000;
const AUTH_REQUIRED = -32000;

/** Thrown when the agent needs a sign-in. `methods` are the ones the plugin can start without a terminal. */
export class AuthRequiredError extends Error {
	constructor(
		message: string,
		readonly methods: acp.AuthMethodAgent[],
	) {
		super(message);
	}
}

/**
 * One ACP agent process and its connection. The plugin is the ACP client:
 * it answers permission requests and receives session updates.
 */
export class AgentClient {
	private child: ChildProcessWithoutNullStreams | null = null;
	private connection: acp.ClientConnection | null = null;
	private sessionId: string | null = null;
	private stderr = "";
	private authMethods: acp.AuthMethodAgent[] = [];
	/** What the agent accepts in a prompt besides text, from `initialize`. */
	promptCapabilities: acp.PromptCapabilities = {};
	/** The session's settings, such as model and effort. */
	configOptions: acp.SessionConfigOption[] = [];
	private agentCapabilities: acp.AgentCapabilities = {};
	private closing = false;

	constructor(
		private readonly agent: AgentDefinition,
		private readonly settings: WithAgentSettings,
		private readonly cwd: string,
		private readonly events: AgentClientEvents,
	) {}

	get running(): boolean {
		return this.connection !== null;
	}

	get hasSession(): boolean {
		return this.sessionId !== null;
	}

	/** Starts the adapter, runs `initialize` and opens a session in the vault. */
	async start(): Promise<void> {
		const node = findNode(this.settings.nodePath);
		if (!node) {
			throw new Error(
				this.settings.nodePath
					? `Node.js not found at ${this.settings.nodePath}`
					: "Node.js not found. Install Node.js 22 or later, or set its path in the settings.",
			);
		}
		const npxCli = findNpxCli(node);
		if (!npxCli) throw new Error(`npx not found next to ${node}`);

		const agentEnv = this.agent.env(this.settings);
		if ("error" in agentEnv) throw new Error(agentEnv.error);

		// The adapter and npx find node through PATH, so the folder of the node we found comes first.
		const env: NodeJS.ProcessEnv = {
			...process.env,
			...agentEnv.env,
			PATH: [dirname(node), process.env.PATH ?? ""].filter(Boolean).join(delimiter),
		};
		// Obsidian runs inside Electron; these would make the child act as Electron.
		delete env.ELECTRON_RUN_AS_NODE;
		delete env.NODE_OPTIONS;

		const child = spawn(node, [npxCli, "--yes", this.agent.packageSpec], {
			cwd: this.cwd,
			env,
			stdio: ["pipe", "pipe", "pipe"],
			windowsHide: true,
		});
		this.child = child;

		child.stderr.setEncoding("utf8");
		child.stderr.on("data", (chunk: string) => {
			this.stderr = (this.stderr + chunk).slice(-STDERR_KEEP);
		});

		const exited = new Promise<never>((_, reject) => {
			child.once("error", (err) => reject(err));
			child.once("exit", (code, signal) => {
				const wasClosing = this.closing;
				this.connection?.close();
				this.connection = null;
				this.child = null;
				const message = wasClosing ? null : this.exitMessage(code, signal);
				this.events.onExit(message);
				reject(new Error(message ?? "Agent stopped"));
			});
		});
		exited.catch(() => undefined);

		const stream = acp.ndJsonStream(toWebWritable(child), toWebReadable(child));

		const app = acp
			.client({ name: "with-agent" })
			.onNotification(acp.methods.client.session.update, ({ params }) => {
				if (params.sessionId !== this.sessionId) return;
				if (params.update.sessionUpdate === "config_option_update") this.setConfig(params.update.configOptions);
				this.events.onUpdate(params.update);
			})
			.onRequest(acp.methods.client.session.requestPermission, async ({ params }) => {
				const outcome = await this.events.onPermission(params);
				return { outcome };
			});

		this.connection = app.connect(stream);
		const agent = this.connection.agent;

		const init = await Promise.race([
			agent.request(acp.methods.agent.initialize, {
				protocolVersion: acp.PROTOCOL_VERSION,
				clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
				clientInfo: { name: "with-agent", version: "0.1.0-beta.4" },
			}),
			exited,
		]);
		this.agentCapabilities = init.agentCapabilities ?? {};
		this.promptCapabilities = this.agentCapabilities.promptCapabilities ?? {};
		// Terminal logins and API keys from the environment cannot be started from a button.
		this.authMethods = (init.authMethods ?? []).filter(
			(m): m is acp.AuthMethodAgent =>
				(!("type" in m) || m.type !== "terminal") && !(m._meta && "api-key" in m._meta),
		);
		await this.newSession(exited);
	}

	/** Runs a sign-in method of the agent, such as a browser login, then opens a session. */
	async authenticate(methodId: string): Promise<void> {
		const agent = this.requireConnection().agent;
		await this.wrap(agent.request(acp.methods.agent.authenticate, { methodId }));
		await this.newSession();
	}

	/** Starts a fresh conversation on the running agent. */
	async newSession(exited?: Promise<never>): Promise<void> {
		const agent = this.requireConnection().agent;
		const request = agent.request(acp.methods.agent.session.new, { cwd: this.cwd, mcpServers: [] });
		const res = await this.wrap(exited ? Promise.race([request, exited]) : request);
		this.sessionId = res.sessionId;
		this.setConfig(res.configOptions);
	}

	get canListSessions(): boolean {
		return !!this.agentCapabilities.sessionCapabilities?.list;
	}

	get canLoadSession(): boolean {
		return !!this.agentCapabilities.loadSession || !!this.agentCapabilities.sessionCapabilities?.resume;
	}

	get currentSessionId(): string | null {
		return this.sessionId;
	}

	/** Past conversations in this vault, newest first. */
	async listSessions(maxPages = 5): Promise<acp.SessionInfo[]> {
		const agent = this.requireConnection().agent;
		const sessions: acp.SessionInfo[] = [];
		let cursor: string | null | undefined = undefined;
		for (let page = 0; page < maxPages; page++) {
			const res: acp.ListSessionsResponse = await this.wrap(
				agent.request(acp.methods.agent.session.list, { cwd: this.cwd, cursor }),
			);
			sessions.push(...res.sessions);
			cursor = res.nextCursor;
			if (!cursor) break;
		}
		return sessions.sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
	}

	/**
	 * Opens a past conversation. With `session/load` the agent replays it through `onUpdate`;
	 * with only `session/resume` the conversation continues without the history on screen.
	 */
	async loadSession(sessionId: string): Promise<{ replayed: boolean }> {
		const agent = this.requireConnection().agent;
		const previous = this.sessionId;
		this.sessionId = sessionId;
		try {
			if (this.agentCapabilities.loadSession) {
				const res = await this.wrap(
					agent.request(acp.methods.agent.session.load, { sessionId, cwd: this.cwd, mcpServers: [] }),
				);
				this.setConfig(res?.configOptions);
				return { replayed: true };
			}
			const res = await this.wrap(agent.request(acp.methods.agent.session.resume, { sessionId, cwd: this.cwd }));
			this.setConfig(res.configOptions);
			return { replayed: false };
		} catch (err) {
			this.sessionId = previous;
			throw err;
		}
	}

	/** Sends a prompt and resolves when the turn ends. Updates arrive through `onUpdate`. */
	async prompt(prompt: acp.ContentBlock[]): Promise<acp.StopReason> {
		const agent = this.requireConnection().agent;
		const sessionId = this.requireSession();
		const res = await this.wrap(
			agent.request(acp.methods.agent.session.prompt, {
				sessionId,
				prompt,
			}),
		);
		return res.stopReason;
	}

	/** Changes a session setting such as the model. */
	async setConfigOption(configId: string, value: string): Promise<void> {
		const agent = this.requireConnection().agent;
		const sessionId = this.requireSession();
		const res = await this.wrap(
			agent.request(acp.methods.agent.session.setConfigOption, { sessionId, configId, value }),
		);
		this.setConfig(res.configOptions);
	}

	private setConfig(options: acp.SessionConfigOption[] | null | undefined): void {
		if (!options) return;
		this.configOptions = options;
		this.events.onConfig?.(options);
	}

	async cancel(): Promise<void> {
		if (!this.connection || !this.sessionId) return;
		await this.connection.agent.notify(acp.methods.agent.session.cancel, { sessionId: this.sessionId });
	}

	stop(): void {
		this.closing = true;
		this.connection?.close();
		this.connection = null;
		const child = this.child;
		this.child = null;
		if (child && child.exitCode === null) {
			child.stdin.end();
			child.kill();
		}
	}

	/** Turns the agent's "authentication required" error into an AuthRequiredError. */
	private async wrap<T>(promise: Promise<T>): Promise<T> {
		try {
			return await promise;
		} catch (err) {
			if (err instanceof acp.RequestError && err.code === AUTH_REQUIRED) {
				throw new AuthRequiredError(err.message, this.authMethods);
			}
			throw err;
		}
	}

	private requireConnection(): acp.ClientConnection {
		if (!this.connection) throw new Error("Agent is not running");
		return this.connection;
	}

	private requireSession(): string {
		if (!this.sessionId) throw new Error("No session");
		return this.sessionId;
	}

	private exitMessage(code: number | null, signal: NodeJS.Signals | null): string {
		const tail = this.stderr.trim().split("\n").slice(-8).join("\n");
		const how = signal ? `signal ${signal}` : `code ${code}`;
		return tail ? `Agent exited (${how}):\n${tail}` : `Agent exited (${how}).`;
	}
}

function toWebWritable(child: ChildProcessWithoutNullStreams): WritableStream<Uint8Array> {
	return new WritableStream<Uint8Array>({
		write(chunk) {
			return new Promise<void>((resolve, reject) => {
				child.stdin.write(chunk, (err) => (err ? reject(err) : resolve()));
			});
		},
		close() {
			child.stdin.end();
		},
		abort() {
			child.stdin.destroy();
		},
	});
}

function toWebReadable(child: ChildProcessWithoutNullStreams): ReadableStream<Uint8Array> {
	return new ReadableStream<Uint8Array>({
		start(controller) {
			child.stdout.on("data", (chunk: Buffer) => controller.enqueue(new Uint8Array(chunk)));
			child.stdout.on("end", () => {
				try {
					controller.close();
				} catch {
					// already closed
				}
			});
			child.stdout.on("error", (err) => controller.error(err));
		},
		cancel() {
			child.stdout.destroy();
		},
	});
}
