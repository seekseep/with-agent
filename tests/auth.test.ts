import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { AgentClient, AuthRequiredError } from "../src/acp/client";
import { DEFAULT_SETTINGS } from "../src/defaults";

function tempDir(t: TestContext): string {
	const dir = mkdtempSync(join(tmpdir(), "with-agent-test-"));
	// On Windows the folder stays locked until the fake agent, which runs in it, has exited.
	t.after(() => {
		try {
			rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
		} catch {
			// A temporary folder left behind does no harm.
		}
	});
	return dir;
}

async function start(t: TestContext, env: Record<string, string> = {}, signInCommands = true): Promise<AgentClient> {
	const dir = tempDir(t);
	const agent = {
		id: "fake",
		name: "Fake",
		signInCommands,
		launch: () => ({
			command: process.execPath,
			args: [join(process.cwd(), "tests", "fake-agent.mjs")],
			env: { FAKE_STATE: join(dir, "signed-in"), ...env },
		}),
	};
	const client = new AgentClient(agent, { ...DEFAULT_SETTINGS }, dir, {
		onUpdate: () => undefined,
		onPermission: async () => ({ outcome: "cancelled" }),
		onExit: () => undefined,
	});
	t.after(() => client.stop());
	await client.start();
	return client;
}

const prompt = [{ type: "text" as const, text: "hi" }];
const isAuthError = (err: unknown) => err instanceof AuthRequiredError;

void test("a missing sign-in is known before the first message, and API keys are not offered", async (t) => {
	const client = await start(t);
	assert.equal(await client.authState(), "unauthenticated");
	assert.deepEqual(client.signInMethods.map((m) => m.id), ["login", "browser"]);
	await assert.rejects(client.prompt(prompt), isAuthError);
});

void test("login commands are only asked for when the agent's can run from a button", async (t) => {
	const client = await start(t, {}, false);
	assert.deepEqual(client.signInMethods.map((m) => m.id), ["browser"]);
});

void test("both kinds of sign-in work", async (t) => {
	const bin = tempDir(t);
	for (const name of ["open", "xdg-open"]) writeFileSync(join(bin, name), "#!/bin/sh\n", { mode: 0o700 });
	for (const index of [0, 1]) {
		const client = await start(t, { PATH: `${bin}:${process.env.PATH}` });
		await client.signIn(client.signInMethods[index]!);
		assert.equal(await client.waitForSignIn(), true);
		assert.equal(await client.prompt(prompt), "end_turn");
	}
});

void test("the sign-in page's address is passed on, and the real command still runs", { skip: process.platform === "win32" }, async (t) => {
	const name = process.platform === "darwin" ? "open" : "xdg-open";
	for (const code of [0, 1]) {
		const bin = tempDir(t);
		writeFileSync(join(bin, name), `#!/bin/sh\necho "$1" > "${bin}/got"\nexit ${code}\n`);
		chmodSync(join(bin, name), 0o700);
		const client = await start(t, { PATH: `${bin}:${process.env.PATH}` });
		const seen: unknown[] = [];
		const done = client.signIn(client.signInMethods[1]!, (url, opened) => seen.push([url, opened]));
		await done;
		assert.equal(readFileSync(join(bin, "got"), "utf8").trim(), "https://example.com/login?a=1&b=2");
		assert.deepEqual(seen, [["https://example.com/login?a=1&b=2", code === 0]]);
	}
});

void test("a failed login gives its reason without the link", async (t) => {
	const client = await start(t, { FAKE_LOGIN: "fail" });
	await assert.rejects(client.signIn(client.signInMethods[0]!), { message: "Login failed: no access" });
});

void test("a login that waits can be cancelled", async (t) => {
	const client = await start(t, { FAKE_LOGIN: "hang" });
	const signIn = assert.rejects(client.signIn(client.signInMethods[0]!));
	await new Promise((resolve) => setTimeout(resolve, 200));
	client.cancelSignIn();
	await signIn;
});

void test("Gemini's missing key counts as a missing sign-in, other errors do not", async (t) => {
	const gemini = await start(t, { FAKE_ERROR: "Gemini API key is missing or not configured." });
	await assert.rejects(gemini.prompt(prompt), isAuthError);
	const other = await start(t, { FAKE_ERROR: "Something else" });
	await assert.rejects(other.prompt(prompt), (err) => !isAuthError(err));
});
