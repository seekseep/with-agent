# with Claude

Chat with [Claude Code](https://code.claude.com) from an Obsidian sidebar, without a terminal.

The plugin is an [Agent Client Protocol (ACP)](https://agentclientprotocol.com) client. It starts the
[Claude ACP adapter](https://github.com/agentclientprotocol/claude-agent-acp) with `npx` and talks to it over
JSON-RPC. Claude Code works in your vault folder.

Desktop only.

## Requirements

- Node.js 22 or later
- Claude Code, signed in (run `claude` once and log in). The plugin never handles your credentials.

## Install (beta)

1. Install [BRAT](https://github.com/TfTHacker/obsidian42-brat).
2. In BRAT, add the beta plugin `seekseep/claude-with-claude`.
3. Open the chat from the ribbon icon or the command "with Claude: Open chat".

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
