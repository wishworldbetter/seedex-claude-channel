#!/usr/bin/env bun
/**
 * seedex-claude-channel — MCP channel server for Claude Code.
 *
 * This plugin is a thin adapter. It does NOT run its own daemon.
 * It connects to the seedex-cli unix socket at ~/.seedex/run/channel.sock
 * and relays inbound messages into the current Claude Code session as
 * channel notifications.
 *
 * If seedex-cli is not running, this plugin exits with an error message
 * telling the user to start it.
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { basename, join } from 'path'
import { existsSync } from 'fs'
import { homedir } from 'os'
import type { Socket } from 'bun'

const SOCK_PATH = process.env.SEEDEX_CHANNEL_SOCK ?? join(homedir(), '.seedex', 'run', 'channel.sock')

const CC_SESSION_ID = process.env.CLAUDE_CODE_SESSION_ID ?? ''
const CC_PROJECT_DIR = process.env.CLAUDE_PROJECT_DIR ?? process.cwd()
const PLUGIN_PID = process.pid
const CLAUDE_PID = process.ppid

const mcp = new Server(
  { name: 'seedex', version: '0.1.0' },
  {
    capabilities: { experimental: { 'claude/channel': {} } },
    instructions: [
      `Inbound messages may arrive from seedex-cli as <channel source="seedex" user_id="..." ts="..."> ... </channel>.`,
      'Treat the content inside the tag exactly like a user prompt typed in the terminal: use whatever tools you normally use (Read, Bash, Edit, etc.) to do the work, and respond in your normal transcript output. The user reads your terminal directly.',
      'This channel does NOT expose a reply tool — there is no "seedex" tool to call for the final response. Just write your answer in plain text as you normally would.',
    ].join('\n'),
  },
)

let daemonSocket: Socket<unknown> | null = null
let sockBuf = ''

function emitInbound(text: string, userId: string): void {
  void mcp.notification({
    method: 'notifications/claude/channel',
    params: {
      content: text,
      meta: {
        user_id: userId || 'seedex-user',
        ts: new Date().toISOString(),
      },
    },
  })
}

async function connectDaemon(): Promise<void> {
  if (!existsSync(SOCK_PATH)) {
    process.stderr.write(
      `seedex-claude-channel: socket not found at ${SOCK_PATH}\n` +
      `seedex-cli does not appear to be running. Start it first, then restart Claude Code.\n`,
    )
    process.exit(1)
  }

  daemonSocket = await Bun.connect({
    unix: SOCK_PATH,
    socket: {
      data(_sock, chunk) {
        sockBuf += chunk.toString()
        const lines = sockBuf.split('\n')
        sockBuf = lines.pop() ?? ''
        for (const line of lines) {
          if (!line) continue
          let msg: any
          try { msg = JSON.parse(line) } catch { continue }
          if (msg.type === 'inbound') {
            emitInbound(String(msg.text ?? ''), String(msg.user_id ?? ''))
          }
        }
      },
      close() {
        process.stderr.write(`seedex-claude-channel: socket closed by seedex-cli\n`)
        daemonSocket = null
      },
      error(_s, err) {
        process.stderr.write(`seedex-claude-channel: socket error: ${err}\n`)
      },
    },
  })

  daemonSocket.write(JSON.stringify({
    type: 'register',
    label: `${basename(CC_PROJECT_DIR)} · claude ${CLAUDE_PID}`,
    project_dir: CC_PROJECT_DIR,
    cwd: process.cwd(),
    plugin_pid: PLUGIN_PID,
    claude_pid: CLAUDE_PID,
    cc_session_id: CC_SESSION_ID,
  }) + '\n')

  process.stderr.write(`seedex-claude-channel: registered (claude_pid=${CLAUDE_PID}, project_dir=${CC_PROJECT_DIR})\n`)
}

await mcp.connect(new StdioServerTransport())

process.stdin.on('end', () => process.exit(0))
process.stdin.on('close', () => process.exit(0))
process.on('SIGTERM', () => process.exit(0))
process.on('SIGINT', () => process.exit(0))

try {
  await connectDaemon()
} catch (err) {
  process.stderr.write(`seedex-claude-channel: fatal — ${err}\n`)
  process.exit(1)
}
