import { spawn, type ChildProcess, type ChildProcessWithoutNullStreams } from "child_process";
import { delimiter } from "path";
import * as acp from "@agentclientprotocol/sdk";
import type { AgentDefinition } from "./agents";
import { BrowserWatch } from "./browser";
import type { WithAgentSettings } from "../defaults";
import { t } from "../i18n";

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

/** A way to sign in that the plugin can start from a button. */
export interface SignInMethod {
	id: string;
	name: string;
	/** Arguments for a sign-in command of the agent. Without them the agent signs in through `authenticate`. */
	command?: { args: string[]; env: Record<string, string> };
}

/** Thrown when the agent needs a sign-in. `methods` are the ones the plugin can start without a terminal. */
export class AuthRequiredError extends Error {
	constructor(
		message: string,
		readonly methods: SignInMethod[],
	) {
		super(message);
	}
}

/** Whether an error text says that the sign-in is missing. Not every agent uses the auth error code. */
const AUTH_MESSAGE = /api key is missing|not logged in|failed to authenticate/i;

export function isAuthMessage(message: string): boolean {
	return AUTH_MESSAGE.test(message);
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
	private authMethods: SignInMethod[] = [];
	private signInProcess: ChildProcess | null = null;
	private browser: BrowserWatch | null = null;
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

	/** Starts the agent's command, with extra arguments for a sign-in. */
	private spawnAgent(extra?: { args: string[]; env: Record<string, string> }): ChildProcessWithoutNullStreams {
		const launch = this.agent.launch(this.settings);
		if ("error" in launch) throw new Error(launch.error);

		const env: NodeJS.ProcessEnv = { ...process.env, ...launch.env, ...extra?.env };
		// Obsidian runs inside Electron; these would make the child act as Electron.
		delete env.ELECTRON_RUN_AS_NODE;
		delete env.NODE_OPTIONS;
		this.browser ??= new BrowserWatch();
		if (this.browser.dir) env.PATH = [this.browser.dir, env.PATH ?? ""].filter(Boolean).join(delimiter);

		return spawn(launch.shell ? `"${launch.command}"` : launch.command, [...launch.args, ...(extra?.args ?? [])], {
			cwd: this.cwd,
			env,
			stdio: ["pipe", "pipe", "pipe"],
			windowsHide: true,
			shell: launch.shell ?? false,
			// A sign-in runs as npx > adapter > CLI. Its own process group lets a cancel reach all of them.
			detached: extra !== undefined && process.platform !== "win32",
		});
	}

	/** Starts the adapter, runs `initialize` and opens a session in the vault. */
	async start(): Promise<void> {
		const child = this.spawnAgent();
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
				clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false, auth: { terminal: !!this.agent.signInCommands } },
				clientInfo: { name: "with-agent", version: "0.1.0-beta.6" },
			}),
			exited,
		]);
		this.agentCapabilities = init.agentCapabilities ?? {};
		this.promptCapabilities = this.agentCapabilities.promptCapabilities ?? {};
		this.authMethods = signInMethods(init.authMethods ?? []);
		await this.newSession(exited);
	}

	/** The sign-ins that can be started from a button. */
	get signInMethods(): SignInMethod[] {
		return this.authMethods;
	}

	/** Asks the agent whether it is signed in. "unknown" when it cannot tell. */
	async authState(): Promise<"authenticated" | "unauthenticated" | "unknown"> {
		if (!this.agentCapabilities.auth?.status) return "unknown";
		try {
			const { state } = await this.requireConnection().agent.request(acp.methods.agent.auth.status, {});
			return state === "authenticated" || state === "unauthenticated" ? state : "unknown";
		} catch {
			return "unknown";
		}
	}

	/** Asks a few times, as an agent may answer with what it knew before it looked again. */
	async waitForSignIn(): Promise<boolean> {
		for (let i = 0; i < 4; i++) {
			if (i > 0) await new Promise((resolve) => window.setTimeout(resolve, 1000));
			if ((await this.authState()) !== "unauthenticated") return true;
		}
		return false;
	}

	/**
	 * Runs a sign-in, such as a browser login. An open conversation is kept.
	 * `onUrl` gets the address of the sign-in page, and whether the agent could open the browser.
	 */
	async signIn(method: SignInMethod, onUrl: (url: string, opened: boolean) => void = () => undefined): Promise<void> {
		this.browser?.start(onUrl);
		try {
			await this.runSignIn(method);
		} finally {
			this.browser?.stop();
		}
	}

	private async runSignIn(method: SignInMethod): Promise<void> {
		if (method.command) await this.runSignInCommand(method.command);
		else await this.wrap(this.requireConnection().agent.request(acp.methods.agent.authenticate, { methodId: method.id }));
		if (!this.hasSession) await this.newSession();
	}

	private runSignInCommand(command: { args: string[]; env: Record<string, string> }): Promise<void> {
		this.cancelSignIn();
		const child = this.spawnAgent(command);
		this.signInProcess = child;
		let output = "";
		const collect = (chunk: Buffer) => {
			output = (output + chunk.toString("utf8")).slice(-STDERR_KEEP);
		};
		child.stdout.on("data", collect);
		child.stderr.on("data", collect);
		// The input stays open: a closed one can make the CLI give up before the browser is done.
		child.stdin.on("error", () => undefined);
		return new Promise((resolve, reject) => {
			child.once("error", reject);
			child.once("close", (code) => {
				if (this.signInProcess === child) this.signInProcess = null;
				if (code === 0) resolve();
				else reject(new Error(signInOutput(output) || t("signInStopped")));
			});
		});
	}

	/** Ends a sign-in command that is waiting for the browser. */
	cancelSignIn(): void {
		const child = this.signInProcess;
		this.signInProcess = null;
		if (!child?.pid || child.exitCode !== null) return;
		if (process.platform === "win32") {
			spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true }).on("error", () => child.kill());
			return;
		}
		try {
			process.kill(-child.pid, "SIGTERM");
		} catch {
			child.kill();
		}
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

	/** Renames the open conversation. Agents without titles keep it only on screen. */
	async setSessionTitle(title: string): Promise<void> {
		if (!this.agentCapabilities.sessionCapabilities?.title || !this.sessionId) return;
		const agent = this.requireConnection().agent;
		await this.wrap(agent.request(acp.methods.agent.session.setTitle, { sessionId: this.sessionId, title }));
	}

	get canDeleteSession(): boolean {
		return !!this.agentCapabilities.sessionCapabilities?.delete;
	}

	/** Deletes a past conversation in the agent's own store. */
	async deleteSession(sessionId: string): Promise<void> {
		const agent = this.requireConnection().agent;
		await this.wrap(agent.request(acp.methods.agent.session.delete, { sessionId }));
		if (this.sessionId === sessionId) this.sessionId = null;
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
		this.cancelSignIn();
		this.browser?.dispose();
		this.browser = null;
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
			const message = err instanceof Error ? err.message : String(err);
			if ((err instanceof acp.RequestError && err.code === AUTH_REQUIRED) || isAuthMessage(message)) {
				throw new AuthRequiredError(message, this.authMethods);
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
		return tail ? `${t("agentExited", { how })}:\n${tail}` : t("agentExited", { how });
	}
}

/** The sign-ins a button can start: the agent's own ones and its login commands. API keys and gateways need input. */
function signInMethods(methods: acp.AuthMethod[]): SignInMethod[] {
	const out: SignInMethod[] = [];
	for (const m of methods) {
		if (m._meta && ("api-key" in m._meta || "gateway" in m._meta)) continue;
		if (/api key/i.test(`${m.name} ${m.description ?? ""}`)) continue;
		if ("type" in m && m.type === "terminal") {
			out.push({ id: m.id, name: m.name, command: { args: m.args ?? [], env: m.env ?? {} } });
		} else {
			out.push({ id: m.id, name: m.name });
		}
	}
	return out;
}

/** The end of a sign-in command's output, without colours and one-time links. */
function signInOutput(output: string): string {
	return output
		// Strips the terminal colour codes (ESC [ … letter) from a sign-in command's output.
		// eslint-disable-next-line no-control-regex -- matches the ESC of terminal colour codes on purpose
		.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "")
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line && !/https?:\/\//.test(line))
		.slice(-4)
		.join("\n");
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
