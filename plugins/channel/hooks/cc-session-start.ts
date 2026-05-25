#!/usr/bin/env bun
/**
 * SessionStart hook for seedex-claude-channel.
 *
 * Claude Code spawns this script every time a new session starts (startup /
 * resume / clear / compact). The stdin JSON contains the real session_id
 * which the plugin process cannot read from env due to fork timing. We
 * forward it to seedex-cli via the channel unix socket along with the
 * Claude Code process pid (walked up the tree from this hook process), so
 * the daemon can pair it with the plugin connection that claimed the same
 * claude_pid at register time.
 *
 * Set SEEDEX_CHANNEL_SKIP=1 in the parent env (e.g. when seedex-cli spawns
 * Claude as a transient SDK subprocess) to skip registration entirely.
 */

import { execSync } from 'child_process'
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

// findClaudePID walks up the process tree until it leaves the chain of
// claude / claude.exe ancestors, returning the topmost claude pid found.
// Mirrors the plugin's implementation so plugin and hook always agree on
// which pid identifies "this Claude Code session" regardless of which
// internal Claude layer spawned each of them.
//
// Fallback (no claude ancestor found): walk fallbackHops levels up.
// hook is spawned directly by the topmost TUI process, so hops=1 means
// process.ppid is the answer.
function findClaudePID(fallbackHops: number): number {
  let topClaudePID = 0
  let pid = process.ppid
  for (let depth = 0; depth < 16; depth++) {
    if (pid <= 1) break
    let cmd = ''
    let ppidStr = ''
    try {
      cmd = execSync(`ps -p ${pid} -o command=`, { encoding: 'utf-8' }).trim()
      ppidStr = execSync(`ps -p ${pid} -o ppid=`, { encoding: 'utf-8' }).trim()
    } catch {
      break
    }
    const exe = (cmd.split(/\s+/, 1)[0] || '').split('/').pop() ?? ''
    if (exe === 'claude' || exe === 'claude.exe') {
      topClaudePID = pid
    } else if (topClaudePID !== 0) {
      return topClaudePID
    }
    const next = parseInt(ppidStr, 10)
    if (!next || next === pid) break
    pid = next
  }
  if (topClaudePID !== 0) return topClaudePID

  let p = process.ppid
  for (let i = 1; i < fallbackHops; i++) {
    try {
      const ppidStr = execSync(`ps -p ${p} -o ppid=`, { encoding: 'utf-8' }).trim()
      const next = parseInt(ppidStr, 10) || 0
      if (!next || next === p || next <= 1) break
      p = next
    } catch {
      break
    }
  }
  return p
}

// hook: spawned directly by TUI, fallback to ppid (1 hop)
const CLAUDE_PID = findClaudePID(1)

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
    session_id: sessionId,
    claude_pid: CLAUDE_PID,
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
