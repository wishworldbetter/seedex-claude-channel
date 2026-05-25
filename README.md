# seedex-claude-channel

[Claude Code](https://claude.com/claude-code) channel plugin that bridges a Claude Code session into the **seedex-cli** daemon. Inbound messages from seedex-cli (iOS app, IM integrations, etc.) arrive in your running Claude Code session as channel notifications.

## Architecture

```
[iOS / IM / external] ──► seedex-cli (daemon) ──► seedex-claude-channel plugin ──► Claude Code
                                  unix socket           MCP stdio + notifications/claude/channel
                          ~/.seedex/run/channel.sock
```

Unlike fakechat/telegram/discord, this plugin **does not run its own daemon**. It is a thin adapter that connects to the seedex-cli unix socket. The session registry, message routing, and external integrations all live in seedex-cli.

## Requirements

- [Claude Code](https://claude.com/claude-code) v2.1.80+
- [Bun](https://bun.sh/) runtime
- [seedex-cli](https://github.com/wishworldbetter/seedex-ai) running

## Install

```bash
claude plugin marketplace add wishworldbetter/seedex-claude-channel
claude plugin install seedex-claude-channel@seedex-claude-channel
```

## Run

```bash
claude \
  --channels plugin:seedex-claude-channel@seedex-claude-channel \
  --dangerously-load-development-channels plugin:seedex-claude-channel@seedex-claude-channel
```

The `--dangerously-load-development-channels` flag is required while this plugin is not on the Anthropic-maintained channel allowlist. See [Claude Code channels research preview](https://code.claude.com/docs/en/channels#research-preview).

In practice you'll invoke this through `seedex-cli` itself, which wraps the command and passes the flags for you.

## Layout

```
.
├── .claude-plugin/marketplace.json
└── plugins/seedex-claude-channel/
    ├── .claude-plugin/plugin.json
    ├── .mcp.json
    ├── server.ts                  # stdio MCP, connects to seedex-cli socket
    ├── hooks/
    │   ├── hooks.json             # SessionStart hook registration
    │   └── cc-session-start.ts    # reports real session UUID to seedex-cli
    └── package.json
```

## Environment overrides

| Variable | Default | Purpose |
|---|---|---|
| `SEEDEX_CHANNEL_SOCK` | `~/.seedex/run/channel.sock` | seedex-cli unix socket path |
| `SEEDEX_CHANNEL_SKIP` | unset | Set to `1` to skip channel registration entirely (use when seedex-cli spawns Claude as a transient SDK subprocess) |

## License

MIT
