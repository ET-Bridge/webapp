/**
 * Client-side cooldown after repeated failed sign-ins. It is a courtesy brake for people and
 * casual scripts, not a security boundary: real rate limiting is the Cloudflare WAF rule on
 * POST /api/v1/login (see README). Kept in localStorage so a reload doesn't reset it.
 */
const KEY = 'etbridge_login_throttle'
const FREE_ATTEMPTS = 5
const BASE_MS = 30_000
const MAX_MS = 15 * 60_000

interface ThrottleState {
  fails: number
  until: number
}

function read(): ThrottleState {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || '')
    if (typeof v?.fails === 'number' && typeof v?.until === 'number') return v
  } catch {}
  return { fails: 0, until: 0 }
}

function write(s: ThrottleState) {
  try { localStorage.setItem(KEY, JSON.stringify(s)) } catch {}
}

/** Milliseconds left before another attempt is allowed (0 = allowed now). */
export function loginCooldownRemaining(now = Date.now()): number {
  return Math.max(0, read().until - now)
}

/** Records a failed attempt; returns the cooldown it started (0 if none yet). */
export function recordLoginFailure(now = Date.now()): number {
  const s = read()
  const fails = s.fails + 1
  const wait = fails >= FREE_ATTEMPTS ? Math.min(MAX_MS, BASE_MS * 2 ** (fails - FREE_ATTEMPTS)) : 0
  write({ fails, until: wait ? now + wait : 0 })
  return wait
}

export function resetLoginThrottle() {
  try { localStorage.removeItem(KEY) } catch {}
}
