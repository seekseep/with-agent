# with Agent

Chat with [Claude Code](https://code.claude.com) or [Codex](https://github.com/openai/codex) from an Obsidian sidebar, without a terminal.

The plugin is an [Agent Client Protocol (ACP)](https://agentclientprotocol.com) client. It starts an ACP adapter with `npx`
([Claude](https://github.com/agentclientprotocol/claude-agent-acp) or
[Codex](https://github.com/agentclientprotocol/codex-acp)) and talks to it over JSON-RPC. The agent works in your
vault folder. Pick the agent at the top of the chat.

Desktop only.

## Requirements

- Node.js 22 or later
- Claude: Claude Code, signed in (`claude auth login`).
- Codex: nothing to install. Sign in with ChatGPT from the chat when asked, or use an existing Codex login.

The plugin never handles your credentials.

## Install (beta)

1. Install [BRAT](https://github.com/TfTHacker/obsidian42-brat).
2. In BRAT, add the beta plugin `seekseep/claude-with-agent`.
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
