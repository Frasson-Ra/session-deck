import type { Turn, UsageWindow } from '../types'

// The panel's own six colors, mid tones that keep 3:1 contrast on light and dark
// grounds alike. The same color means the same thing in the usage line and in
// the tree: green for room left and for what is open, gray for neutral.
export const PALETTE = {
  green: '#1F9D55',
  yellow: '#C98A00',
  orange: '#D9622B',
  red: '#E0464E',
  purple: '#9A5CF0',
  gray: '#7D8590',
} as const

// How full something is, in five bands: the context, the 5-hour and the weekly
// limits all read on this one scale.
const BANDS: { below: number; color: string }[] = [
  { below: 25, color: PALETTE.green },
  { below: 50, color: PALETTE.gray },
  { below: 75, color: PALETTE.yellow },
  { below: 90, color: PALETTE.orange },
]
export const toneOf = (percent: number) => BANDS.find(b => percent < b.below)?.color ?? PALETTE.red

// The context window as a sky: clear while there is room, stormy near the end.
const ICONS = ['☀', '☁', '☂', '☇']
type Sky = { icon: string; color: string }
export function skyOf(percent: number): Sky {
  const band = BANDS.findIndex(b => percent < b.below)

  return { icon: ICONS[band] ?? '↯', color: toneOf(percent) }
}

// A token count in a few characters: 950, 134.4k, 1M.
export function compact(n: number): string {
  const scaled = (value: number, unit: string) => `${Math.round(value * 10) / 10}${unit}`
  if (n >= 1_000_000) {
    return scaled(n / 1_000_000, 'M')
  }
  if (n >= 1_000) {
    return scaled(n / 1_000, 'k')
  }

  return String(n)
}

// Time left, in the largest units that read well: <1m, 45m, 2h13m, 1d 3h.
// Minutes round up, so nothing reads as over while time remains.
export function timeLeft(ms: number): string {
  if (!(ms > 0)) {
    return ''
  }
  const totalMinutes = Math.ceil(ms / 60_000)
  if (ms < 60_000) {
    return '<1m'
  }
  const days = Math.floor(totalMinutes / 1_440)
  const hours = Math.floor((totalMinutes % 1_440) / 60)
  const minutes = totalMinutes % 60
  if (days > 0) {
    return hours === 0 ? `${days}d` : `${days}d ${hours}h`
  }
  if (hours > 0) {
    return minutes === 0 ? `${hours}h` : `${hours}h${minutes < 10 ? '0' : ''}${minutes}m`
  }

  return `${minutes}m`
}

// Time until a window resets, empty when it is unknown or already past.
export function untilReset(resetsAt: string | undefined, now: number): string {
  const at = resetsAt === undefined ? Number.NaN : new Date(resetsAt).getTime()

  return Number.isFinite(at) ? timeLeft(at - now) : ''
}

// The account's windows, short: 5h, week, or the kind itself.
export function windowName(kind: string): string {
  if (kind === 'five_hour') {
    return '5h'
  }
  if (kind === 'seven_day') {
    return 'week'
  }

  return kind.split('_').join(' ')
}

// The 5-hour window, then the week, then anything else.
export function inReadingOrder(windows: readonly UsageWindow[]): UsageWindow[] {
  const place = (kind: string) => ['five_hour', 'seven_day'].indexOf(kind) >>> 0

  return [...windows].sort((a, b) => place(a.kind) - place(b.kind))
}

// How long the prompt cache lasts after a turn: 5 minutes, or an hour with
// extended caching (the default).
export const cacheLifetime = (option: unknown) => (option === '5m' ? 5 : 60) * 60_000

// A turn read back from the store, only if it is this session's.
export function turnOf(saved: unknown, sessionId: string): Turn | null {
  if (typeof saved !== 'object' || saved === null) {
    return null
  }
  const s = saved as Record<string, unknown>
  if (s.sessionId !== sessionId) {
    return null
  }
  const at = s.at
  const read = s.read
  const wrote = s.wrote
  const fresh = s.fresh
  if (typeof at !== 'number' || typeof read !== 'number' || typeof wrote !== 'number' || typeof fresh !== 'number') {
    return null
  }

  return { at, read, wrote, fresh }
}

export type CacheState = { state: 'unknown' } | { state: 'warm'; leftMs: number } | { state: 'cold' }

// Whether the last main turn's prompt is still cached. A turn that cached
// nothing says nothing either way.
export function cacheState(turn: Turn | null, now: number, lifetimeMs: number): CacheState {
  if (turn === null || turn.read === 0 && turn.wrote === 0) {
    return { state: 'unknown' }
  }
  const leftMs = turn.at + lifetimeMs - now

  return leftMs > 0 ? { state: 'warm', leftMs } : { state: 'cold' }
}

// What the fork is asked for before the conversation is cleared.
export const SUMMARY_REQUEST = `This conversation is about to be cleared, and a new one will pick up the work from your summary alone.
Write that summary in the language we have been using, in at most about 600 words, without calling any tool, under these headings:
- Objective: what the work is for.
- Finished: what is done, naming the files and commands that matter.
- In progress: what is half done or still running.
- Choices: decisions taken, their reasons, constraints and the person's stated preferences.
- Next steps: what to do next, in order.
- Pending: questions or approvals that still need the person.`

// The first message of the new conversation, carrying the summary.
export const resumeWith = (summary: string) =>
  `[Clear & continue] The last conversation was cleared to make room. It left this summary; the files on disk are as it left them.
Pick up from "Next steps", and ask me before any step that needs my decision or approval.
<summary>
${summary}
</summary>`

// What /session-deck makes of its argument: 1 or on shows the panel, 0 or off
// hides it, nothing flips it; anything else is not understood.
export const switchOf = (args: string, shown: boolean): boolean | null => {
  const word = args.trim().toLowerCase()
  if (word === '') {
    return !shown
  }

  return ['1', 'on'].includes(word) ? true : ['0', 'off'].includes(word) ? false : null
}
