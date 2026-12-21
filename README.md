# with Agent

Chat with [Claude Code](https://code.claude.com), [Codex](https://github.com/openai/codex),
[Gemini CLI](https://github.com/google-gemini/gemini-cli) or [Cursor](https://cursor.com/cli) from a sidebar, without
a terminal.

- The note you have open is attached to your message, so you can ask about it right away.
- When you pick an agent, a checklist shows what it still needs (Node.js, the CLI, a sign-in) with a link to fix each.
- Past conversations can be renamed, searched, archived and deleted.
- Links to notes in a reply open the note.
- Follows Obsidian's language (English and Japanese).

The plugin is an [Agent Client Protocol (ACP)](https://agentclientprotocol.com) client. It starts the ACP program you
installed ([Claude](https://github.com/agentclientprotocol/claude-agent-acp),
[Codex](https://github.com/agentclientprotocol/codex-acp), Gemini CLI or Cursor CLI) and talks to it over JSON-RPC. The
agent works in your vault folder. Pick the agent under the message box.

Desktop only.

## Requirements

Install what the agent you use needs. The chat shows a checklist of what is missing, with the command to copy.

- All but Cursor: [Node.js](https://nodejs.org/) 22 or later.
- Claude: [Claude Code](https://code.claude.com/docs/en/setup), signed in, and the ACP adapter:
  `npm install -g @agentclientprotocol/claude-agent-acp@0.118.1`
- Codex: `npm install -g @agentclientprotocol/codex-acp@2.16.1` (it includes Codex). Sign in from the chat.
- Gemini: `npm install -g @google/gemini-cli@0.74.1`. Sign in from the chat.
- Cursor: the [Cursor CLI](https://cursor.com/docs/cli/installation), signed in (`cursor-agent login`).

The plugin does not download or install anything itself. If a program is not found, set its path in the settings.

The plugin never handles your credentials.

## What this plugin uses outside your vault

- **Programs on your computer.** It looks for the programs above in your `PATH` and the usual install folders, and runs
  them. You can set their paths in the settings.
- **Network.** The agent you choose talks to its own service (Anthropic, OpenAI, Google or Cursor), with the account you
  sign in with. The plugin itself sends nothing anywhere and has no telemetry.
- **Account.** Each agent needs its own account (for example a Claude or ChatGPT plan).
- **Files.** The agent works in your vault folder. What it may read or change depends on the agent and the permission
  mode you choose; with the default mode it asks before each edit.

## Install (beta)

1. Install [BRAT](https://github.com/TfTHacker/obsidian42-brat).
2. In BRAT, add the beta plugin `seekseep/with-agent`.
3. Open the chat from the ribbon icon or the command "with Agent: Open chat".

If Node.js or Claude Code is not found, set its path in the plugin settings.

## Development

```sh
npm install
npm run dev     # watch build
npm run build   # type check and production build
```

Releases are built by GitHub Actions when a tag such as `0.1.0-beta.1` is pushed. Tags with a `-` are
published as pre-releases.

## License

MIT
