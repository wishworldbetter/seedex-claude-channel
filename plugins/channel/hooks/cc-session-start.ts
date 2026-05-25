#!/usr/bin/env bun
/**
 * SessionStart hook for seedex-claude-channel.
 *
 * Claude Code spawns this script via stdin every time a new session starts.
 * The stdin JSON contains the real session_id (which the plugin process
 * cannot read from env due to fork timing). We forward it to seedex-cli
 * via the channel unix socket so it can build a full registry of which
 * cc_session_id is currently held by which plugin connection.
 *
 * Set SEEDEX_CHANNEL_SKIP=1 in the parent env (e.g. when seedex-cli spawns
 * Claude as a transient SDK subprocess) to skip registration entirely.
 */

import { existsSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'
import type { Socket } from 'bun'

if (process.env.SEEDEX_CHANNEL_SKIP === '1') {
  process.exit(0)
}

const SOCK_PATH = process.env.SEEDEX_CHANNEL_SOCK ?? join(homedir(), '.seedex', 'run', 'channel.sock')
const MAX_ATTEMPTS = 15
const ATTEMPT_INTERVAL_MS = 200

let raw = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', chunk => { raw += chunk })

process.stdin.on('end', async () => {
  let payload: any
  try { payload = JSON.parse(raw) } catch { process.exit(0) }

  const sessionId = payload?.session_id
  if (!sessionId) process.exit(0)

  const message = JSON.stringify({
    type: 'cc_session',
    cc_session_id: sessionId,
    transcript_path: payload?.transcript_path ?? '',
    cwd: payload?.cwd ?? '',
    source: payload?.source ?? '',
    hook_ppid: process.ppid,
  }) + '\n'

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    if (!existsSync(SOCK_PATH)) {
      await Bun.sleep(ATTEMPT_INTERVAL_MS)
      continue
    }
    try {
      const sock: Socket<unknown> = await Bun.connect({
        unix: SOCK_PATH,
        socket: { data() {}, close() {}, error() {} },
      })
      sock.write(message)
      await Bun.sleep(50)
      sock.end()
      process.exit(0)
    } catch {
      await Bun.sleep(ATTEMPT_INTERVAL_MS)
    }
  }
  process.exit(0)
})

setTimeout(() => process.exit(0), 8000)
