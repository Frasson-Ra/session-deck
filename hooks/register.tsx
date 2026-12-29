import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderSurface, SessionContextUsage, SessionMessage, SessionRateLimit } from 'claude-code'

import type { Flow, Issue, PullRequest, Ref } from '../types'
import type { Said } from './refs'
import { issueInTitle, lastRefAcross, lastRefIn, prsToShow, sameRef } from './refs'
import {
  PALETTE,
  SUMMARY_REQUEST,
  cacheLifetime,
  cacheState,
  compact,
  inReadingOrder,
  resumeWith,
  switchOf,
  skyOf,
  toneOf,
  timeLeft,
  turnOf,
  untilReset,
  windowName,
} from './usage'

// session-deck: the session's usage on one line (context, the account's
// windows, the prompt cache and Clear & continue) and, under it, the issue the
// conversation is about, with its parent and its pull requests.

const context = atom({ plugin: 'session-deck', key: 'context' } as const, null)
const windows = atom({ plugin: 'session-deck', key: 'windows' } as const, [])
const turn = atom({ plugin: 'session-deck', key: 'turn' } as const, null)
const tick = atom({ plugin: 'session-deck', key: 'tick' } as const, 0)
const ticker = atom({ plugin: 'session-deck', key: 'ticker' } as const, '')
const flow = atom({ plugin: 'session-deck', key: 'flow' } as const, 'idle')
const problem = atom({ plugin: 'session-deck', key: 'problem' } as const, '')
const issue = atom({ plugin: 'session-deck', key: 'issue' } as const, null)
const prs = atom({ plugin: 'session-deck', key: 'prs' } as const, [])
const focus = atom({ plugin: 'session-deck', key: 'focus' } as const, null)
const focused = atom({ plugin: 'session-deck', key: 'focused' } as const, null)
const cursor = atom({ plugin: 'session-deck', key: 'cursor' } as const, '')
const isShown = atom({ plugin: 'session-deck', key: 'isShown' } as const, true)

// The store keeps the last turn, so a reload still knows the cache, and the
// last summary Clear & continue wrote.
const TURN_KEY = 'turn'
const SUMMARY_KEY = 'summary'
const SHOWN_KEY = 'shown'
const COMMAND = 'session-deck'
// How often the countdowns redraw.
const TICK_MS = 15_000
// How many of the newest transcript rows the first read looks through.
const SCAN_LAST = 400

// The icons are Lucide's (lucide-static 1.96.0, ISC): circle-dot-dashed for the
// parent and circle-dot for the conversation's issue. An Svg is drawn as an image,
// so its stroke takes a fixed color, from the panel's palette, which reads on
// light and dark. The terminal draws no Svg: glyphs one cell wide stand in there.
const GREEN = PALETTE.green
const GRAY = PALETTE.gray
const lucide = (body: string, color: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`
// The conversation's issue's center dot breathes: its opacity eases down and back.
const BREATH =
  '<animate attributeName="opacity" values="1;0.15;1" dur="2.4s" calcMode="spline" keyTimes="0;0.5;1" keySplines="0.45 0 0.55 1;0.45 0 0.55 1" repeatCount="indefinite"/>'
// The center dot, as Lucide draws it (stroked, so it reads solid).
const centerDot = (breathes: boolean) => `<circle cx="12" cy="12" r="1">${breathes ? BREATH : ''}</circle>`
const CIRCLE_DOT_DASHED =
  '<path d="M10.1 2.18a9.9 9.9 0 0 1 3.8 0"/><path d="M17.6 3.71a10 10 0 0 1 2.69 2.7"/><path d="M21.82 10.1a9.9 9.9 0 0 1 0 3.8"/><path d="M20.29 17.6a10 10 0 0 1-2.7 2.69"/><path d="M13.9 21.82a9.9 9.9 0 0 1-3.8 0"/><path d="M6.4 20.29a10 10 0 0 1-2.69-2.7"/><path d="M2.18 13.9a9.9 9.9 0 0 1 0-3.8"/><path d="M3.71 6.4a10 10 0 0 1 2.7-2.69"/>'
const CIRCLE = '<circle cx="12" cy="12" r="10"/>'
const ICONS = {
  parent: { body: CIRCLE_DOT_DASHED, color: GRAY, glyph: '○', alt: 'issue pai' },
  own: { body: CIRCLE, color: GREEN, glyph: '◉', alt: 'issue da conversa' },
} as const
const ICON_SIZE = 14
// The tree's lines, drawn to sit under the icon above: a line down from its
// center, a small bend, then right to the next icon. A tee keeps going down.
const ELBOW_HEIGHT = 18
// The bend's size, in pixels.
const ELBOW_BEND = 2
// The straight line across after the bend, in pixels (the line down is
// ELBOW_HEIGHT / 2 - ELBOW_BEND = 7).
const ELBOW_ACROSS = 6
const ELBOW_WIDTH = ICON_SIZE / 2 + ELBOW_BEND + ELBOW_ACROSS
const treeLine = (path: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${ELBOW_WIDTH}" height="${ELBOW_HEIGHT}" viewBox="0 0 ${ELBOW_WIDTH} ${ELBOW_HEIGHT}" fill="none" stroke="${GRAY}" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`
const MID = ICON_SIZE / 2
const ELBOW = treeLine(`M${MID} 0V${ELBOW_HEIGHT / 2 - ELBOW_BEND}Q${MID} ${ELBOW_HEIGHT / 2} ${MID + ELBOW_BEND} ${ELBOW_HEIGHT / 2}H${ELBOW_WIDTH}`)
// Room for a line that the row above has no more of: it keeps the icons in step.
const BLANK = `<svg xmlns="http://www.w3.org/2000/svg" width="${ELBOW_WIDTH}" height="${ELBOW_HEIGHT}" viewBox="0 0 ${ELBOW_WIDTH} ${ELBOW_HEIGHT}"/>`
const TEE = treeLine(`M${MID} 0V${ELBOW_HEIGHT}M${MID} ${ELBOW_HEIGHT / 2}H${ELBOW_WIDTH}`)
// The row in focus: a quiet ground on the surfaces that draw one, and a mark at
// its end on the terminal. Its icon stays as Lucide draws it.
const FOCUS_GROUND = 'userMessageBackground'
const FOCUS_MARK = '◂'

// The pull request's icon by its state, as GitHub shows them, in the panel's colors: Lucide's
// git-pull-request (open), git-pull-request-draft, git-merge and
// git-pull-request-closed. In focus, a dot pulses in the circle at its head.
const PR_LOOKS = {
  open: {
    color: PALETTE.green,
    glyph: '●',
    body: '<circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M13 6h3a2 2 0 0 1 2 2v7"/><line x1="6" x2="6" y1="9" y2="21"/>',
    alt: 'PR aberta',
  },
  draft: {
    color: GRAY,
    glyph: '◌',
    body: '<circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M18 6V5"/><path d="M18 11v-1"/><line x1="6" x2="6" y1="9" y2="21"/>',
    alt: 'PR em rascunho',
  },
  merged: {
    color: PALETTE.purple,
    glyph: '◆',
    body: '<circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M6 21V9a9 9 0 0 0 9 9"/>',
    alt: 'PR com merge',
  },
  closed: {
    color: PALETTE.red,
    glyph: '×',
    body: '<path d="m15.5 3.5 5 5"/><path d="m15.5 8.5 5-5"/><path d="M18 11.62V15"/><path d="M6 9v12"/><circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/>',
    alt: 'PR fechada',
  },
} as const
const prLook = (p: PullRequest) =>
  PR_LOOKS[p.state === 'MERGED' ? 'merged' : p.state === 'CLOSED' ? 'closed' : p.isDraft ? 'draft' : 'open']

// One number, read as whichever it is, with what it links to: an issue's parent
// and the pull requests that close it, a pull request's state and the issues it
// closes. gh fills {owner} and {repo} from the checkout when no link named them.
const REF_QUERY =
  'query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){issueOrPullRequest(number:$n){__typename ' +
  '... on Issue{number title url parent{number title url} closedByPullRequestsReferences(first:20,includeClosedPrs:true){nodes{number title url state isDraft}}} ' +
  '... on PullRequest{number title url state isDraft closingIssuesReferences(first:1){nodes{number title url parent{number title url}}}}}}}'
// Pull requests whose title names the issue, the common way "(#243)": GitHub
// links a PR to its issue only when the PR targets the default branch.
const SEARCH_QUERY = 'query($q:String!){search(query:$q,type:ISSUE,first:20){nodes{... on PullRequest{number title url state isDraft}}}}'

type RefNode = { number: number; title?: string; url?: string }
type PrNode = RefNode & { state?: string; isDraft?: boolean }
type IssueNode = RefNode & { parent?: RefNode | null }
type AnyNode =
  | (IssueNode & { __typename: 'Issue'; closedByPullRequestsReferences?: { nodes?: PrNode[] } })
  | (PrNode & { __typename: 'PullRequest'; closingIssuesReferences?: { nodes?: IssueNode[] } })

const toIssue = (n: IssueNode): Issue => ({
  number: n.number,
  url: n.url,
  title: n.title,
  parent: n.parent ? { number: n.parent.number, url: n.parent.url, title: n.parent.title } : undefined,
})
const toPr = (n: PrNode): PullRequest | null =>
  typeof n.url !== 'string'
    ? null
    : {
        number: n.number,
        url: n.url,
        title: n.title,
        state: n.state === 'MERGED' || n.state === 'CLOSED' ? n.state : 'OPEN',
        isDraft: n.isDraft === true,
      }
// "owner/name" out of a GitHub URL.
const repoOf = (url: string | undefined) => /github\.com\/([\w.-]+\/[\w.-]+)\//.exec(url ?? '')?.[1]

async function gh($: EngineInterface, args: string[]): Promise<unknown> {
  const run = await $.process.run(['gh', ...args], { cwd: await $.session.cwd(), timeoutMs: 15_000 })

  return run.exitCode === 0 ? JSON.parse(run.stdout) : null
}

async function lookUp($: EngineInterface, number: number, repo: string | undefined): Promise<AnyNode | null> {
  const [o = '{owner}', r = '{repo}'] = repo === undefined ? [] : repo.split('/')
  const got = await gh($, ['api', 'graphql', '-f', `query=${REF_QUERY}`, '-F', `o=${o}`, '-F', `r=${r}`, '-F', `n=${number}`, '--jq', '.data.repository.issueOrPullRequest'])

  return got !== null && typeof got === 'object' && typeof (got as AnyNode).number === 'number' ? (got as AnyNode) : null
}

async function prsNamingIssue($: EngineInterface, issue: Issue): Promise<PullRequest[]> {
  const repo = repoOf(issue.url)
  if (repo === undefined) {
    return []
  }
  const got = (await gh($, ['api', 'graphql', '-f', `query=${SEARCH_QUERY}`, '-F', `q=repo:${repo} is:pr in:title "#${issue.number}"`, '--jq', '.data.search.nodes'])) as PrNode[] | null
  return (got ?? [])
    .filter(n => typeof n?.number === 'number' && issueInTitle(n.title) === issue.number)
    .map(toPr)
    .filter((p): p is PullRequest => p !== null)
}

// Reads the issue and pull request a reference points at, and shows them, as
// long as the conversation has not moved on to another one meanwhile.
// The pull request a branch is the head of, newest first, open or not.
async function prOfBranch($: EngineInterface, branch: string): Promise<number | null> {
  const got = (await gh($, ['pr', 'list', '--head', branch, '--state', 'all', '--limit', '1', '--json', 'number'])) as { number?: unknown }[] | null
  const number = got?.[0]?.number

  return typeof number === 'number' ? number : null
}

async function resolveFocus($: EngineInterface, ref: Ref) {
  try {
    const number = ref.kind === 'branch' ? await prOfBranch($, ref.branch ?? '') : ref.number
    if (number === null) {
      return
    }
    const node = await lookUp($, number, ref.repo)
    if (node === null) {
      return
    }
    let foundIssue: Issue | null = null
    let foundPrs: PullRequest[] = []
    let linked: PrNode[] = []
    if (node.__typename === 'Issue') {
      foundIssue = toIssue(node)
      linked = node.closedByPullRequestsReferences?.nodes ?? []
    } else {
      const own = toPr(node)
      foundPrs = own === null ? [] : [own]
      // The issue it closes, or the one its title names; read whole, so the
      // pull requests GitHub links to it come too, and not only this one.
      const closes = node.closingIssuesReferences?.nodes?.[0]
      const number = closes?.number ?? issueInTitle(node.title)
      if (number !== null && number !== undefined) {
        const other = await lookUp($, number, repoOf(closes?.url) ?? ref.repo ?? repoOf(node.url))
        if (other?.__typename === 'Issue') {
          foundIssue = toIssue(other)
          linked = other.closedByPullRequestsReferences?.nodes ?? []
        } else if (closes !== undefined) {
          foundIssue = toIssue(closes)
        }
      }
    }
    // Every pull request of the issue: those GitHub links to it and those
    // whose title names it, one each, oldest first.
    if (foundIssue !== null) {
      const all = [...foundPrs, ...linked.map(toPr).filter((p): p is PullRequest => p !== null), ...(await prsNamingIssue($, foundIssue))]
      foundPrs = all.filter((p, i) => all.findIndex(q => q.number === p.number) === i).sort((a, b) => a.number - b.number)
    }
    if (!sameRef(await read($, focus), ref)) {
      return
    }
    await update($, issue, () => foundIssue)
    await update($, prs, () => foundPrs)
    await update($, focused, () => node.number)
  } catch {
    // Best effort: the line keeps whatever it showed.
  }
}

// Points the line at a new reference, when it is one.
async function point($: EngineInterface, ref: Ref | null) {
  if (ref === null || (ref.kind === 'branch' && ref.branch === '') || sameRef(await read($, focus), ref)) {
    return
  }
  await update($, focus, () => ref)
  if (await read($, isShown)) {
    void resolveFocus($, ref)
  }
}

// The transcript's rows as the reader takes them. Tagged blocks (reminders,
// pasted context) are left out: they are not the person's words.
const saidOf = (rows: readonly SessionMessage[]): Said[] =>
  rows.map(m => ({
    role: m.role,
    text: m.text.replace(/<([a-zA-Z][\w-]*)[^>]*>[\s\S]*?<\/\1>/g, ' '),
    commands: m.toolUses
      .filter(t => t.tool === 'Bash' && typeof t.input.command === 'string')
      .map(t => ({ command: String(t.input.command), output: t.text ?? '' })),
  }))

// Reads the rows added since the last read and points the line at the last
// reference among them. The first read, or one after the cursor's row is gone
// (a /clear), takes the newest rows.
async function readConversation($: EngineInterface) {
  const readUpTo = await read($, cursor)
  let rows = await $.session.messages(readUpTo === '' ? { last: SCAN_LAST } : { after: readUpTo })
  if ('deny' in rows) {
    rows = await $.session.messages({ last: SCAN_LAST })
    if ('deny' in rows) {
      return
    }
  }
  const newest = rows.at(-1)?.uuid
  if (newest !== undefined) {
    await update($, cursor, () => newest)
  }
  await point($, lastRefAcross(saidOf(rows)))
}

// What a Bash call printed: its stdout and stderr (git push writes to stderr),
// else the text the model read.
const printed = (result: unknown, text: string | undefined) => {
  const r = result as { stdout?: unknown; stderr?: unknown } | null | undefined
  const parts = [r?.stdout, r?.stderr].filter((x): x is string => typeof x === 'string' && x !== '')

  return parts.length > 0 ? parts.join('\n') : (text ?? '')
}

// Takes in what the engine measured: the context window and the account's windows.
async function takeMeasure($: EngineInterface, measured: SessionContextUsage, limits: readonly SessionRateLimit[]) {
  const { tokens, window } = measured
  if (tokens !== undefined && tokens > 0 && window > 0) {
    const percent = Math.round(measured.percent ?? (100 * tokens) / window)
    await update($, context, () => ({ tokens, window, percent }))
  }
  if (limits.length > 0) {
    await update($, windows, () => limits.map(({ kind, percentUsed, resetsAt }) => ({ kind, percentUsed, resetsAt })))
  }
}

// Ends a Clear & continue that could not finish, saying why.
async function halt($: EngineInterface, why: string) {
  await update($, flow, (): Flow => 'idle')
  await update($, problem, () => why)
  void $.ui.toast(why)
}

// Clear & continue: a fork writes the summary, the conversation is cleared and
// the new one starts from the summary. Nothing is cleared before the summary
// exists; if a later step fails, the summary goes to the clipboard.
async function clearAndContinue($: EngineInterface, surface: RenderSurface) {
  await update($, problem, () => '')
  await update($, flow, (): Flow => 'summarizing')
  let summary = ''
  try {
    const answer = await $.model.fork({ prompt: SUMMARY_REQUEST })
    if (!answer.isAnswered) {
      await halt($, answer.reason === 'nothing-to-fork' ? 'Ainda não há o que resumir.' : `Não deu para resumir a sessão (${answer.reason}).`)

      return
    }
    summary = answer.text.trim()
    if (summary === '') {
      await halt($, 'O resumo veio vazio; nada foi limpo.')

      return
    }
    await $.store.set(SUMMARY_KEY, { text: summary, at: await $.clock.now() })
    await update($, flow, (): Flow => 'clearing')
    await $.command.run({ command: 'clear' })
    await update($, flow, (): Flow => 'continuing')
    await $.prompt.submit({ text: resumeWith(summary), asUser: true })
    await update($, flow, (): Flow => 'idle')
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error)
    let copied = false
    if (summary !== '') {
      const result = await $.ui.copy({ text: summary, surface }).catch(() => undefined)
      copied = result?.isCopied === true
    }
    await halt($, copied ? `Clear & continue parou (${why}). O resumo está na área de transferência.` : `Clear & continue parou (${why}).`)
  }
}

export const register: Register = (on, options) => {
  const lifetimeMs = cacheLifetime(options.cacheTtl)
  const me = Math.random().toString(36).slice(2)

  on('session.start', async ($, e, next) => {
    // One ticker per session: a reload starts its own and the old one, finding
    // another owner, stops at its next tick.
    await update($, ticker, () => me)
    const clock = $.clock.every(TICK_MS, () => {
      void read($, ticker)
        .then(async owner => {
          if (owner === me) {
            await update($, tick, n => n + 1)
          } else {
            clock.cancel()
          }
        })
        .catch(() => clock.cancel())
    })
    await $.command.register({ name: COMMAND, description: 'Show (1) or hide (0) the session-deck panel' })
    const stored = await $.store.get(SHOWN_KEY)
    await update($, isShown, () => stored !== false)
    // A reload drops a Clear & continue under way.
    await update($, flow, (): Flow => 'idle')
    const kept = turnOf(await $.store.get(TURN_KEY), await $.session.id())
    if (kept !== null) {
      await update($, turn, was => was ?? kept)
    }
    void readConversation($).catch(() => undefined)
    try {
      const usage = await $.session.usage()
      await takeMeasure($, usage.context, usage.rateLimits)
    } catch {
      // Nothing measured yet; the first measurement fills the line.
    }

    return next(e)
  })

  on('session.measure', async ($, e, next) => {
    await takeMeasure($, e.context, e.rateLimits)

    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) {
      // A new turn retires the last failure.
      await update($, problem, () => '')
      // New references first; then the one in view again, so a pull request
      // opened, marked ready or merged meanwhile shows its new state.
      void readConversation($)
        .then(async () => {
          const ref = await read($, focus)
          if (ref !== null && (await read($, isShown))) {
            await resolveFocus($, ref)
          }
        })
        .catch(() => undefined)
      if (e.usage !== undefined) {
        const at = await $.clock.now()
        const seen = { at, read: e.usage.cache_read_input_tokens, wrote: e.usage.cache_creation_input_tokens, fresh: e.usage.input_tokens }
        await update($, turn, () => seen)
        await $.store.set(TURN_KEY, { sessionId: await $.session.id(), ...seen })
      }
    }

    return next(e)
  })

  // A /clear starts the conversation's figures and its tree over; the
  // account's windows stay.
  on('session.end', async ($, e, next) => {
    if (e.reason === 'clear') {
      await update($, context, () => null)
      await update($, turn, () => null)
      await $.store.set(TURN_KEY, null)
      await update($, focus, () => null)
      await update($, focused, () => null)
      await update($, issue, () => null)
      await update($, prs, () => [])
      await update($, cursor, () => '')
    }

    return next(e)
  })

  // The person's own words point the tree at once, before the turn runs.
  on('prompt.submit', async ($, e, next) => {
    void point($, lastRefIn({ role: 'user', text: e.text, commands: [] })).catch(() => undefined)

    return next(e)
  })

  // So does a command Claude runs, mid-turn: gh on an issue or a pull request,
  // git checkout, switch or push on a branch. What it printed says which branch
  // a bare git push sent.
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const result = await next(e)
    if (e.agentId === undefined) {
      const output = 'deny' in result && result.deny !== undefined ? '' : printed(result.result, result.text)
      void point($, lastRefIn({ role: 'assistant', text: '', commands: [{ command: e.command, output }] })).catch(() => undefined)
    }

    return result
  })

  on('command.run', { command: COMMAND }, async ($, e) => {
    try {
      const wanted = switchOf(e.args, await read($, isShown))
      if (wanted === null) {
        return { text: 'Use /session-deck 1 to show the panel or /session-deck 0 to hide it.' }
      }
      await update($, isShown, () => wanted)
      await $.store.set(SHOWN_KEY, wanted)
      if (!wanted) {
        return { text: 'session-deck hidden. /session-deck 1 shows it again.' }
      }
      // Back on: catch up with what the conversation pointed at meanwhile.
      void readConversation($)
        .then(async () => {
          const ref = await read($, focus)
          if (ref !== null) {
            await resolveFocus($, ref)
          }
        })
        .catch(() => undefined)

      return { text: 'session-deck shown.' }
    } catch (error) {
      return { text: `session-deck could not switch: ${error instanceof Error ? error.message : String(error)}` }
    }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey || !(await read($, isShown))) {
      return next(e)
    }
    const measured = await read($, context)
    const limits = inReadingOrder(await read($, windows))
    const lastTurn = await read($, turn)
    const step: Flow = await read($, flow)
    const why = await read($, problem)
    const current = await read($, issue)
    const requests = await read($, prs)
    // Read so each tick redraws the countdowns.
    await read($, tick)
    const hasTree = current !== null || requests.length > 0
    if (measured === null && limits.length === 0 && lastTurn === null && !hasTree) {
      return next(e)
    }
    const { Box, Text, Button, Link } = $.ui.resolve(e)
    // The terminal draws no Svg: there, glyphs one cell wide and the tree's box
    // characters stand in for the icons and lines.
    const elements = $.ui.resolve(e)
    const Svg = e.surface !== 'terminal' && 'Svg' in elements ? elements.Svg : undefined
    const inFocus = await read($, focused)
    const hasParent = current?.parent !== undefined
    // One row of the tree: where it hangs (nothing, └ or ├, under the icon above),
    // its icon, its number linked, and its title cut to the line. The row in
    // focus gets a quiet ground and its title at full strength; on the terminal,
    // a ◂ at its end.
    const treeRow = (row: {
      key: string
      indent: boolean
      line: 'none' | 'elbow' | 'tee'
      icon: string
      glyph: string
      color: string
      alt: string
      number: number
      url: string | undefined
      title: string | undefined
      isFocused: boolean
    }) => {
      const label = (
        <Text color={Svg === undefined ? row.color : undefined} hover={{ underline: true }}>
          {Svg === undefined ? `${row.glyph} #${row.number}` : `#${row.number}`}
        </Text>
      )
      const branch = row.line === 'elbow' ? '└' : row.line === 'tee' ? '├' : ''

      return (
        <Box
          key={row.key}
          flexDirection="row"
          gap={Svg === undefined ? 1 : 'xs'}
          alignItems="center"
          backgroundColor={row.isFocused && Svg !== undefined ? FOCUS_GROUND : undefined}
        >
          {Svg === undefined && branch !== '' && <Text dimColor>{row.indent ? `  ${branch}` : branch}</Text>}
          {Svg !== undefined && row.indent && <Svg source={BLANK} alt="" width={ELBOW_WIDTH} height={ELBOW_HEIGHT} />}
          {Svg !== undefined && row.line !== 'none' && (
            <Svg source={row.line === 'tee' ? TEE : ELBOW} alt="" width={ELBOW_WIDTH} height={ELBOW_HEIGHT} />
          )}
          {Svg !== undefined && <Svg source={row.icon} alt={row.alt} width={ICON_SIZE} height={ICON_SIZE} />}
          {row.url !== undefined ? <Link href={row.url}>{label}</Link> : label}
          {row.title !== undefined && row.title !== '' && (
            <Box flexShrink={1} minWidth={0}>
              <Text wrap="truncate-end" maxLines={1} dimColor={!row.isFocused} bold={row.isFocused && Svg === undefined}>
                {row.title}
              </Text>
            </Box>
          )}
          {row.isFocused && Svg === undefined && <Text color={row.color}>{FOCUS_MARK}</Text>}
        </Box>
      )
    }
    const { shown, hidden } = prsToShow(requests, inFocus)
    const repo = repoOf(current?.url ?? requests[0]?.url)
    const morePrs =
      repo === undefined || current === null
        ? undefined
        : `https://github.com/${repo}/pulls?q=${encodeURIComponent(`is:pr "#${current.number}"`)}`
    const tree = [
      current?.parent !== undefined &&
        treeRow({
          key: 'issue-parent',
          indent: false,
          line: 'none',
          icon: lucide(ICONS.parent.body + centerDot(false), ICONS.parent.color),
          glyph: ICONS.parent.glyph,
          color: GRAY,
          alt: ICONS.parent.alt,
          number: current.parent.number,
          url: current.parent.url,
          title: current.parent.title,
          isFocused: false,
        }),
      current !== null &&
        treeRow({
          key: 'issue-own',
          indent: false,
          line: hasParent ? 'elbow' : 'none',
          icon: lucide(ICONS.own.body + centerDot(true), ICONS.own.color),
          glyph: ICONS.own.glyph,
          color: GREEN,
          alt: ICONS.own.alt,
          number: current.number,
          url: current.url,
          title: current.title,
          isFocused: inFocus === current.number,
        }),
      ...shown.map((p, i) => {
        const look = prLook(p)
        const isFocused = inFocus === p.number

        return treeRow({
          key: `pr-${p.number}`,
          indent: hasParent,
          line: current === null ? 'none' : i === shown.length - 1 && hidden === 0 ? 'elbow' : 'tee',
          icon: lucide(look.body, look.color),
          glyph: look.glyph,
          color: look.color,
          alt: look.alt,
          number: p.number,
          url: p.url,
          title: p.title,
          isFocused,
        })
      }),
      hidden > 0 && (
        <Box key="pr-more" flexDirection="row" gap={Svg === undefined ? 1 : 'xs'} alignItems="center">
          {Svg === undefined && <Text dimColor>{hasParent ? '  └' : '└'}</Text>}
          {Svg !== undefined && hasParent && <Svg source={BLANK} alt="" width={ELBOW_WIDTH} height={ELBOW_HEIGHT} />}
          {Svg !== undefined && <Svg source={ELBOW} alt="" width={ELBOW_WIDTH} height={ELBOW_HEIGHT} />}
          {morePrs !== undefined ? (
            <Link href={morePrs}>
              <Text dimColor hover={{ underline: true }}>{`+${hidden} PRs`}</Text>
            </Link>
          ) : (
            <Text dimColor>{`+${hidden} PRs`}</Text>
          )}
        </Box>
      ),
    ]
    const now = await $.clock.now()
    const cache = cacheState(lastTurn, now, lifetimeMs)
    const isIdle = step === 'idle'
    const canClear = isIdle && !e.props.isWorking && (measured !== null || lastTurn !== null)
    const sky = measured === null ? undefined : skyOf(measured.percent)

    // The usage line: each item straight in the row, as a fragment would be
    // drawn as a column. While Clear & continue asks and works, it takes the line.
    return (
      <Box flexDirection="column" paddingX={1}>
        <Box flexDirection="row" flexWrap="wrap" columnGap={2} alignItems="center">
          {isIdle && measured !== null && sky !== undefined && (
            <Box flexDirection="row" gap={1}>
              <Text color={sky.color} bold>{`${sky.icon} ${measured.percent}%`}</Text>
              <Text dimColor>{`${compact(measured.tokens)}/${compact(measured.window)}`}</Text>
            </Box>
          )}
          {isIdle &&
            limits.map(w => (
              <Box flexDirection="row" gap={1}>
                <Text dimColor>{windowName(w.kind)}</Text>
                <Text color={toneOf(w.percentUsed)}>{`${Math.round(w.percentUsed)}%`}</Text>
                {untilReset(w.resetsAt, now) !== '' && <Text dimColor>{`↻${untilReset(w.resetsAt, now)}`}</Text>}
              </Box>
            ))}
          {isIdle && (
            <Box flexDirection="row" gap={1}>
              <Text dimColor>cache</Text>
              {cache.state === 'warm' && <Text color={PALETTE.green}>{`warm ${timeLeft(cache.leftMs)}`}</Text>}
              {cache.state === 'cold' && <Text color={PALETTE.yellow}>cold</Text>}
              {cache.state === 'unknown' && <Text dimColor>–</Text>}
            </Box>
          )}
          {canClear && <Button key="clear-continue" label="Clear & continue" onPress={() => void update($, flow, (): Flow => 'confirm')} />}
          {step === 'confirm' && <Text bold>Summarize and clear?</Text>}
          {step === 'confirm' && <Text dimColor>{cache.state === 'warm' ? 'cheap, the cache is warm' : 'costs more, the cache is cold'}</Text>}
          {step === 'confirm' && (
            <Button key="confirm-yes" variant="primary" label="Yes, clear" onPress={press => void clearAndContinue($, press.surface)} />
          )}
          {step === 'confirm' && <Button key="confirm-no" label="Cancel" onPress={() => void update($, flow, (): Flow => 'idle')} />}
          {step === 'summarizing' && <Text color="claude">Summarizing the session…</Text>}
          {step === 'clearing' && <Text color="claude">Clearing…</Text>}
          {step === 'continuing' && <Text color="claude">Continuing from the summary…</Text>}
        </Box>
        {/* A rule between the usage line and the tree: a thin bar on the surfaces
            that draw one, a row of ─ on the terminal. */}
        {isIdle && hasTree &&
          (Svg === undefined ? (
            <Text dimColor wrap="truncate-end" maxLines={1}>
              {'─'.repeat(Math.max(1, e.props.bodyColumns - 2))}
            </Text>
          ) : (
            <Box key="divider" width="100%" height={0.1} marginY="sm" backgroundColor="promptBorder" />
          ))}
        {isIdle && hasTree && (
          <Box key="issue-tree" flexDirection="column">
            {tree}
          </Box>
        )}
        {why !== '' && isIdle && <Text color={PALETTE.red}>{why}</Text>}
      </Box>
    )
  })
}
