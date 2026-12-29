import type { Ref } from '../types'

// What the conversation points at on GitHub: the issue or pull request it
// talks about, read from the person's words and the commands Claude ran.

// A title cut to fit beside the number.
export const clip = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`)

// What the references are read from: the person's words, and the shell
// commands Claude ran with what they printed.
export type Said = { role: 'user' | 'assistant'; text: string; commands: { command: string; output: string }[] }

type Found = Ref & { at: number }

const LINK = /github\.com\/([\w.-]+\/[\w.-]+)\/(issues|pull)\/(\d+)/g
const NAMED = /\b(issue|pr|pull request)\s*#?(\d+)\b/gi
const BARE = /(?:^|[\s(])#(\d{2,})\b/g
const GH_ACT =
  /\bgh\s+(issue|pr)\s+(?:view|edit|comment|close|reopen|ready|merge|checks|diff|review|checkout|develop|lock|unlock|pin|unpin)\s+(\d+)\b/g
const GH_CREATE = /\bgh\s+(issue|pr)\s+create\b/
// A branch the session moves to or pushes: git checkout/switch, with or without
// -b/-c, and git push with or without a refspec (git -C <dir> too).
const GIT_MOVE = /\bgit\s+(?:-C\s+\S+\s+)?(?:checkout|switch)\s+(?:-[bBcC]\s+)?([^\s;&|'"-][^\s;&|'"]*)/g
const GIT_PUSH = /\bgit\s+(?:-C\s+\S+\s+)?push\b([^;&|\n]*)/g
// What git push prints for each ref it sent: "   1a2b..3c4d  feat/x -> feat/x".
const PUSHED = /\s(?:\+|\*)?\s*\S+\s+->\s+(?:refs\/heads\/)?([^\s]+)/g

// A command as the shell runs it, without the text it carries: heredoc bodies
// and quoted strings (a script, a commit message, a PR body) are blanked, so a
// "git push" written inside them is not read as one that ran.
export const bareCommand = (command: string) =>
  command
    .replace(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n\s*\2(?=\s|$)/g, ' ')
    .replace(/<<-?\s*['"]?\w+['"]?[^\n]*\n[\s\S]*$/, ' ')
    .replace(/'[^']*'/g, "''")
    .replace(/"(?:\\.|[^"\\])*"/g, '""')

// The branch a git push sent: its refspec's destination, else the last ref its
// output names; empty when neither says.
export const pushedBranch = (args: string, output: string): string => {
  const words = args.trim().split(/\s+/).filter(w => w !== '' && !w.startsWith('-'))
  const refspec = words[1]
  if (refspec !== undefined) {
    const to = refspec.replace(/^\+/, '').split(':').at(-1) ?? ''

    return to === 'HEAD' ? '' : to.replace(/^refs\/heads\//, '')
  }

  return [...output.matchAll(PUSHED)].at(-1)?.[1] ?? ''
}

const linkRefs = (text: string, from: number): Found[] =>
  [...text.matchAll(LINK)].map(m => ({
    number: Number(m[3]),
    kind: m[2] === 'pull' ? ('pr' as const) : ('issue' as const),
    repo: m[1],
    at: from + (m.index ?? 0),
  }))

// The last issue or pull request one message points at: a GitHub link or a
// named or bare #number in the person's words, a gh command Claude ran on one,
// or the link a gh create printed. Null when it points at none.
export const lastRefIn = (said: Said): Ref | null => {
  const found: Found[] = []
  if (said.role === 'user') {
    found.push(...linkRefs(said.text, 0))
    for (const m of said.text.matchAll(NAMED)) {
      found.push({ number: Number(m[2]), kind: (m[1] ?? '').toLowerCase() === 'issue' ? 'issue' : 'pr', at: m.index ?? 0 })
    }
    for (const m of said.text.matchAll(BARE)) {
      found.push({ number: Number(m[1]), kind: 'any', at: m.index ?? 0 })
    }
  }
  said.commands.forEach((c, i) => {
    const at = 1_000_000 * (i + 1)
    const command = bareCommand(c.command)
    for (const m of command.matchAll(GH_ACT)) {
      found.push({ number: Number(m[2]), kind: m[1] === 'pr' ? 'pr' : 'issue', at: at + (m.index ?? 0) })
    }
    if (GH_CREATE.test(command)) {
      found.push(...linkRefs(c.output, at + 500_000))
    }
    for (const m of command.matchAll(GIT_MOVE)) {
      found.push({ number: 0, kind: 'branch', branch: m[1] ?? '', at: at + (m.index ?? 0) })
    }
    for (const m of command.matchAll(GIT_PUSH)) {
      const branch = pushedBranch(m[1] ?? '', c.output)
      if (branch !== '') {
        found.push({ number: 0, kind: 'branch', branch, at: at + (m.index ?? 0) })
      }
    }
  })
  // Of two at the same place, the link, which names the repository, wins.
  const last = found.sort((a, b) => a.at - b.at || (a.repo === undefined ? -1 : 1)).at(-1)
  if (last === undefined) {
    return null
  }

  if (last.kind === 'branch') {
    return { number: 0, kind: 'branch', branch: last.branch ?? '' }
  }

  return last.repo === undefined ? { number: last.number, kind: last.kind } : { number: last.number, kind: last.kind, repo: last.repo }
}

// The last reference across messages, oldest first; null when none has one.
export const lastRefAcross = (said: readonly Said[]): Ref | null =>
  said.reduce<Ref | null>((was, s) => lastRefIn(s) ?? was, null)

export const sameRef = (a: Ref | null, b: Ref | null) =>
  a !== null &&
  b !== null &&
  (a.kind === 'branch' || b.kind === 'branch'
    ? a.kind === b.kind && a.branch === b.branch
    : a.number === b.number && (a.repo ?? '') === (b.repo ?? ''))

// The pull requests the tree shows, ordered by status: waiting for review
// (open), then draft, then merged, then closed; oldest first within a status.
// Up to MAX_PRS all show: a "+1" would take the same line as the pull request it
// hides. Past that, SHOWN_PRS are kept: the one in focus always, then by status,
// newest first. `hidden` is how many were left out.
export const MAX_PRS = 4
export const SHOWN_PRS = 3
type Listed = { number: number; state: string; isDraft?: boolean }
const statusRank = (p: Listed) => (p.state === 'MERGED' ? 2 : p.state === 'CLOSED' ? 3 : p.isDraft === true ? 1 : 0)
const byStatus = (a: Listed, b: Listed) => statusRank(a) - statusRank(b) || a.number - b.number
export const prsToShow = <P extends Listed>(all: readonly P[], focused: number | null) => {
  if (all.length <= MAX_PRS) {
    return { shown: [...all].sort(byStatus), hidden: 0 }
  }
  const keep = (p: P) => (p.number === focused ? -1 : statusRank(p))
  const kept = [...all].sort((a, b) => keep(a) - keep(b) || b.number - a.number).slice(0, SHOWN_PRS)

  return { shown: kept.sort(byStatus), hidden: all.length - kept.length }
}

// The issue a pull request's title names, the common way: "... (#243)".
export const issueInTitle = (title: string | undefined): number | null => {
  const m = /\(#(\d+)\)/.exec(title ?? '')

  return m === null ? null : Number(m[1])
}
