import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { clip, issueInTitle, lastRefAcross, lastRefIn, prsToShow, pushedBranch, sameRef } from './refs'
import { cacheLifetime, cacheState, compact, inReadingOrder, PALETTE, skyOf, switchOf, timeLeft, toneOf, turnOf, untilReset, windowName } from './usage'

const NOW = Date.parse('2026-10-09T12:00:00Z')
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const BAND = {
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 10,
    bodyColumns: 110,
    scroll: { offset: 0, bodyRows: 10 },
    view: {},
  },
} as const
// A slash command typed at the prompt.
const typed = (args: string) => ({ command: 'session-deck', args, origin: { kind: 'composer' as const }, presentation: { isFullscreen: false, columns: 110 } })
const mount = ($: Engine, surface: 'terminal' | 'desktop' = 'desktop') => $.ui.mount({ plugin: 'session-deck', surface, ...BAND })

test('the sky darkens as the context fills', () => {
  expect([0, 24, 25, 49, 50, 74, 75, 89, 90, 100].map(p => skyOf(p).icon).join('')).toBe('☀☀☁☁☂☂☇☇↯↯')
  expect(skyOf(5).color).toBe(PALETTE.green)
  expect(skyOf(99).color).toBe(PALETTE.red)
})

test('token counts read short', () => {
  expect([950, 1_000, 134_400, 295_800, 200_000, 1_000_000, 1_250_000].map(compact)).toEqual(['950', '1k', '134.4k', '295.8k', '200k', '1M', '1.3M'])
})

test('limits read on the same five bands as the context', () => {
  const { green, gray, yellow, orange, red } = PALETTE
  expect([0, 24, 25, 49, 50, 74, 75, 89, 90, 100].map(toneOf)).toEqual([green, green, gray, gray, yellow, yellow, orange, orange, red, red])
  expect([0, 30, 60, 80, 95].map(p => skyOf(p).color)).toEqual([0, 30, 60, 80, 95].map(toneOf))
})

test('time left reads in the largest units and never shows zero early', () => {
  expect(timeLeft(0)).toBe('')
  expect(timeLeft(-5)).toBe('')
  expect(timeLeft(20_000)).toBe('<1m')
  expect(timeLeft(MINUTE + 1)).toBe('2m')
  expect(timeLeft(45 * MINUTE)).toBe('45m')
  expect(timeLeft(2 * HOUR + 5 * MINUTE)).toBe('2h05m')
  expect(timeLeft(3 * HOUR)).toBe('3h')
  expect(timeLeft(27 * HOUR)).toBe('1d 3h')
  expect(timeLeft(48 * HOUR)).toBe('2d')
  expect(untilReset('2026-10-09T14:13:00Z', NOW)).toBe('2h13m')
  expect(untilReset('2026-10-09T10:00:00Z', NOW)).toBe('')
  expect(untilReset(undefined, NOW)).toBe('')
  expect(untilReset('amanhã', NOW)).toBe('')
})

test('the windows read 5h, then week, then the rest', () => {
  const order = inReadingOrder([
    { kind: 'spend_limit', percentUsed: 1 },
    { kind: 'seven_day', percentUsed: 2 },
    { kind: 'five_hour', percentUsed: 3 },
  ])
  expect(order.map(w => windowName(w.kind))).toEqual(['5h', 'week', 'spend limit'])
})

test('a stored turn comes back only for its own session, and only whole', () => {
  const stored = { sessionId: 'a', at: NOW, read: 10, wrote: 2, fresh: 1 }
  expect(turnOf(stored, 'a')).toEqual({ at: NOW, read: 10, wrote: 2, fresh: 1 })
  expect(turnOf(stored, 'b')).toBeNull()
  expect(turnOf({ ...stored, read: '10' }, 'a')).toBeNull()
  expect(turnOf(null, 'a')).toBeNull()
  expect(turnOf('turn', 'a')).toBeNull()
})

test('the cache stays warm for its lifetime after a turn', () => {
  const t = { at: NOW, read: 8000, wrote: 500, fresh: 20 }
  expect(cacheState(t, NOW + 15 * MINUTE, cacheLifetime('1h'))).toEqual({ state: 'warm', leftMs: 45 * MINUTE })
  expect(cacheState(t, NOW + 15 * MINUTE, cacheLifetime('5m'))).toEqual({ state: 'cold' })
  expect(cacheState(t, NOW + HOUR, cacheLifetime(undefined))).toEqual({ state: 'cold' })
  expect(cacheState({ at: NOW, read: 0, wrote: 0, fresh: 90 }, NOW, cacheLifetime('1h'))).toEqual({ state: 'unknown' })
  expect(cacheState(null, NOW, cacheLifetime('1h'))).toEqual({ state: 'unknown' })
})

// The engine beneath the mod: a clock, a store, the session's identity and
// the events the mod passes on.
function world(on: On, stored: Record<string, unknown> = {}) {
  const clock = mock.clock(on, { now: NOW })
  mock.store(on, stored)
  mock.env(on, {})
  on('command.register', () => ({ value: { command: 'session-deck' } }))
  on('session.id', () => ({ value: 'abc' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('ui.render', () => ({ type: 'Box', props: {}, children: [] }))
  on('session.usage', () => ({ value: { startedAt: NOW, context: { window: 200000 }, rateLimits: [] } }))

  return clock
}

// A session that has been working: 67% of the window, both limits, one turn.
async function busy($: Engine) {
  await $.session.measure({
    context: { tokens: 134400, window: 200000, percent: 67 },
    rateLimits: [
      { kind: 'seven_day', percentUsed: 18, resetsAt: '2026-10-13T15:00:00Z' },
      { kind: 'five_hour', percentUsed: 42, resetsAt: '2026-10-09T14:13:00Z' },
    ],
    cost: { usd: 3.1 },
    changed: ['context', 'rateLimits', 'cost'],
  })
  await $.turn.complete({
    answer: 'pronto',
    durationMs: 800,
    isAborted: false,
    turnId: 't1',
    reason: 'answer',
    usage: { input_tokens: 40, output_tokens: 10, cache_read_input_tokens: 8000, cache_creation_input_tokens: 600, model: 'x' },
  })
}

test('the usage line shows the context, the windows with their resets, and the cache', async ($, on) => {
  world(on)
  await busy($)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await mount($, surface)
    for (const text of [/^☂ 67%$/, /^134\.4k\/200k$/, /^5h$/, /^42%$/, /^↻2h13m$/, /^week$/, /^18%$/, /^↻4d 3h$/, /^cache$/, /^warm 1h$/]) {
      expect(await ui.find({ type: 'Text', text })).toBeDefined()
    }
    // No money on the line.
    expect(await ui.find({ type: 'Text', text: /\$/ })).toBeUndefined()
    expect(await ui.find({ type: 'Button', key: 'clear-continue' })).toBeDefined()
    // One line: the only columns are the mod's wrapper and the engine's own.
    expect(JSON.stringify(await ui.drawn()).split('"flexDirection":"column"')).toHaveLength(3)
    await ui.unmount()
  }
})

test('nothing shows before there is something to show, nor over a survey', async ($, on) => {
  world(on)
  const ui = await mount($)
  expect(await ui.find({ type: 'Text', text: /%/ })).toBeUndefined()
  await busy($)
  expect(await ui.find({ type: 'Text', text: /^☂ 67%$/ })).toBeDefined()
  await ui.redraw({ ...BAND.props, hasSurvey: true })
  expect(await ui.find({ type: 'Text', text: /^☂ 67%$/ })).toBeUndefined()
  await ui.unmount()
})

test('/session-deck 0 hides the panel, 1 brings it back, and the choice is kept', async ($, on) => {
  world(on)
  await busy($)
  const ui = await mount($)
  expect(await ui.find({ type: 'Text', text: /^☂ 67%$/ })).toBeDefined()
  const off = await $.command.run(typed('0'))
  expect(off.text).toMatch(/hidden/)
  expect(await ui.find({ type: 'Text', text: /^☂ 67%$/ })).toBeUndefined()
  const odd = await $.command.run(typed('maybe'))
  expect(odd.text).toMatch(/session-deck 1/)
  expect(await ui.find({ type: 'Text', text: /^☂ 67%$/ })).toBeUndefined()
  const back = await $.command.run(typed('1'))
  expect(back.text).toMatch(/shown/)
  expect(await ui.find({ type: 'Text', text: /^☂ 67%$/ })).toBeDefined()
  await ui.unmount()
})

test('a panel hidden in an earlier session starts hidden', async ($, on) => {
  world(on, { shown: false })
  await $.session.start({ cwd: '/work', surface: 'desktop', isInteractive: true })
  await busy($)
  const ui = await mount($)
  expect(await ui.find({ type: 'Text', text: /%/ })).toBeUndefined()
  await ui.unmount()
})

test('the switch reads 1, 0, on, off, and nothing as a flip', () => {
  expect([switchOf('1', false), switchOf(' on ', false), switchOf('0', true), switchOf('OFF', true)]).toEqual([true, true, false, false])
  expect([switchOf('', true), switchOf('', false), switchOf('2', true)]).toEqual([false, true, null])
})

// An hour of clock, a redraw every 15 seconds: slower than the default timeout on a busy machine.
test('the countdowns move with the clock and the cache goes cold on its own', { timeoutMs: 20_000 }, async ($, on) => {
  const clock = world(on)
  await $.session.start({ cwd: '/work', surface: 'desktop', isInteractive: true })
  await busy($)
  const ui = await mount($)
  expect(await ui.find({ type: 'Text', text: /^warm 1h$/ })).toBeDefined()
  await clock.advance(30 * MINUTE)
  expect(await ui.find({ type: 'Text', text: /^warm 30m$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^↻1h43m$/ })).toBeDefined()
  await clock.advance(31 * MINUTE)
  expect(await ui.find({ type: 'Text', text: /^cold$/ })).toBeDefined()
  await ui.unmount()
})

test('Clear & continue asks first, and Cancel leaves everything as it was', async ($, on) => {
  world(on)
  let forks = 0
  on('model.fork', () => {
    forks += 1

    return { value: { isAnswered: false, reason: 'aborted', usage: {} as never } } as never
  })
  await busy($)
  const ui = await mount($)
  await ui.press({ key: 'clear-continue' })
  expect(await ui.find({ type: 'Text', text: /^Summarize and clear\?$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /cheap, the cache is warm/ })).toBeDefined()
  await ui.press({ key: 'confirm-no' })
  expect(await ui.find({ type: 'Button', key: 'clear-continue' })).toBeDefined()
  expect(forks).toBe(0)
  await ui.unmount()
})

test('Clear & continue writes the summary, clears, then starts from it', async ($, on) => {
  world(on)
  const steps: string[] = []
  let asked = ''
  let sent = ''
  on('model.fork', (_, e) => {
    steps.push('fork')
    asked = e.prompt

    return { value: { isAnswered: true, text: '  Objective: entregar.\nNext steps: rodar os testes.  ', usage: {} as never } }
  })
  on('command.run', { command: 'clear' }, () => {
    steps.push('clear')

    return { text: '' }
  })
  on('prompt.submit', (_, e) => {
    steps.push('submit')
    sent = e.text

    return { text: e.text }
  })
  await busy($)
  const ui = await mount($)
  await ui.press({ key: 'clear-continue' })
  await ui.press({ key: 'confirm-yes' })
  expect(steps).toEqual(['fork', 'clear', 'submit'])
  expect(asked).toContain('Next steps')
  expect(sent).toContain('<summary>\nObjective: entregar.\nNext steps: rodar os testes.\n</summary>')
  expect(await ui.find({ type: 'Button', key: 'clear-continue' })).toBeDefined()
  await ui.unmount()
})

test('without a summary nothing is cleared, and the line says why', async ($, on) => {
  world(on)
  let cleared = false
  on('model.fork', () => ({ value: { isAnswered: false, reason: 'api-error', status: 529, error: 'overloaded', usage: {} as never } }) as never)
  on('command.run', { command: 'clear' }, () => {
    cleared = true

    return { text: '' }
  })
  await busy($)
  const ui = await mount($)
  await ui.press({ key: 'clear-continue' })
  await ui.press({ key: 'confirm-yes' })
  expect(cleared).toBe(false)
  expect(await ui.find({ type: 'Text', text: /Não deu para resumir a sessão \(api-error\)/ })).toBeDefined()
  await ui.unmount()
})

test('if the clear fails, the summary is kept on the clipboard', async ($, on) => {
  world(on)
  let clipboard = ''
  on('model.fork', () => ({ value: { isAnswered: true, text: 'Objective: guardar.', usage: {} as never } }))
  on('command.run', { command: 'clear' }, () => {
    throw new Error('indisponível')
  })
  on('ui.copy', (_, e) => {
    clipboard = e.text

    return { value: { isCopied: true } } as never
  })
  await busy($)
  const ui = await mount($)
  await ui.press({ key: 'clear-continue' })
  await ui.press({ key: 'confirm-yes' })
  expect(clipboard).toBe('Objective: guardar.')
  expect(await ui.find({ type: 'Text', text: /O resumo está na área de transferência/ })).toBeDefined()
  await ui.unmount()
})

test('no Clear & continue mid-turn, and a /clear starts the conversation over', async ($, on) => {
  world(on)
  await busy($)
  const ui = await mount($)
  await ui.redraw({ ...BAND.props, isWorking: true })
  expect(await ui.find({ type: 'Button', key: 'clear-continue' })).toBeUndefined()
  await ui.redraw(BAND.props)
  await $.session.end({ reason: 'clear', sessionId: 's1', resume: { id: 's1' } as never })
  expect(await ui.find({ type: 'Text', text: /^☂ 67%$/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /^warm/ })).toBeUndefined()
  // The account's windows are not the conversation's.
  expect(await ui.find({ type: 'Text', text: /^42%$/ })).toBeDefined()
  await ui.unmount()
})

test('before any turn the cache reads unknown', async ($, on) => {
  world(on)
  await $.session.measure({ context: { tokens: 1000, window: 200000, percent: 1 }, rateLimits: [], changed: ['context'] })
  const ui = await mount($)
  expect(await ui.find({ type: 'Text', text: /^–$/ })).toBeDefined()
  await ui.unmount()
})

test("a reload finds the last turn in the store, if it is this session's", async ($, on) => {
  const stored = (sessionId: string) => ({ turn: { sessionId, at: NOW - 10 * MINUTE, read: 8000, wrote: 600, fresh: 40 } })
  world(on, stored('abc'))
  await $.session.start({ cwd: '/work', surface: 'desktop', isInteractive: true })
  await $.session.measure({ context: { tokens: 1000, window: 200000, percent: 1 }, rateLimits: [], changed: ['context'] })
  const ui = await mount($)
  expect(await ui.find({ type: 'Text', text: /^warm 50m$/ })).toBeDefined()
  await ui.unmount()
})

test('a turn stored by another session is ignored', async ($, on) => {
  world(on, { turn: { sessionId: 'other', at: NOW - MINUTE, read: 8000, wrote: 600, fresh: 40 } })
  await $.session.start({ cwd: '/work', surface: 'desktop', isInteractive: true })
  await $.session.measure({ context: { tokens: 1000, window: 200000, percent: 1 }, rateLimits: [], changed: ['context'] })
  const ui = await mount($)
  expect(await ui.find({ type: 'Text', text: /^–$/ })).toBeDefined()
  await ui.unmount()
})

// The conversation and GitHub as the issue segment meets them: the transcript
// rows the session holds, and what gh answers per number.
type Node = Record<string, unknown>
function github(on: On, rows: object[], nodes: Record<number, Node>, search: Node[] = [], heads: Record<string, number> = {}) {
  on('session.cwd', () => ({ value: '/repo' }))
  on('session.messages', () => ({ value: rows as never }))
  on('process.run', (_, e) => {
    const out = (exitCode: number, stdout: string) => ({ exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false })
    const head = e.argv.indexOf('--head')
    if (head !== -1) {
      const pr = heads[e.argv[head + 1] ?? '']

      return { value: out(0, JSON.stringify(pr === undefined ? [] : [{ number: pr }])) }
    }
    const n = e.argv.find(a => a.startsWith('n='))
    if (n !== undefined) {
      const node = nodes[Number(n.slice(2))]

      return { value: node === undefined ? out(1, '') : out(0, JSON.stringify(node)) }
    }

    return { value: out(0, JSON.stringify(search)) }
  })
}
const said = (role: 'user' | 'assistant', text: string, uuid: string, toolUses: object[] = []) => ({ role, text, toolUses, uuid })
const ISSUE_243 = {
  __typename: 'Issue',
  number: 243,
  title: 'Mostrar o issue da conversa',
  url: 'https://github.com/o/r/issues/243',
  parent: { number: -88, title: 'Virada do ano', url: 'https://github.com/o/r/issues/-88' },
  closedByPullRequestsReferences: { nodes: [] },
}
const PR_250 = { number: 250, title: 'feat: mostrar o issue da conversa (#243)', url: 'https://github.com/o/r/pull/250', state: 'OPEN', isDraft: true }

test('the issue the conversation points at, with its parent and the PR that names it', async ($, on) => {
  const clock = world(on)
  github(on, [said('user', 'olha a https://github.com/o/r/issues/243 por favor', 'u1')], { 243: ISSUE_243 }, [PR_250])
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await clock.advance(1_000)
  const ui = await $.ui.mount({ plugin: 'session-deck', surface: 'desktop', ...BAND })
  expect(await ui.find({ type: 'Text', text: /^#243$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^#-88$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^#250$/ })).toBeDefined()
  const drawn = JSON.stringify(await ui.drawn())
  expect(drawn).toMatch(/PR em rascunho/)
  expect(drawn).toMatch(/issues\/-88/)
  // Each title shows on its own row, beside its number.
  expect(await ui.find({ type: 'Text', text: /^Mostrar o issue da conversa$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^Virada do ano$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^feat: mostrar o issue da conversa \(#243\)$/ })).toBeDefined()
  expect(drawn).not.toMatch(/"position":"absolute"/)
  // The tree sits under the usage line, one row each.
  expect(drawn).toMatch(/"key":"issue-tree"/)
  await ui.unmount()
  const term = await $.ui.mount({ plugin: 'session-deck', surface: 'terminal', ...BAND })
  expect(await term.find({ type: 'Text', text: /^◉ #243$/ })).toBeDefined()
  expect(await term.find({ type: 'Text', text: /^○ #-88$/ })).toBeDefined()
  expect(await term.find({ type: 'Text', text: /^└$/ })).toBeDefined()
  // The pull request hangs under the issue's icon.
  expect(await term.find({ type: 'Text', text: /^ {2}└$/ })).toBeDefined()
  expect(await term.find({ type: 'Text', text: /^◌ #250$/ })).toBeDefined()
  // On the terminal the rule is a row of ─.
  expect(JSON.stringify(await term.drawn())).toMatch(/"─{20,}"/)
  // The issue is in focus: one ◂ marks its row.
  expect(JSON.stringify(await term.drawn()).split('◂')).toHaveLength(2)
  await term.unmount()
})

test('a pull request the conversation points at brings the issue its title names', async ($, on) => {
  const clock = world(on)
  github(
    on,
    [
      said('user', 'veja o issue #243', 'u1'),
      said('assistant', 'vou olhar', 'a1', [{ tool: 'Bash', tool_use_id: 't', input: { command: 'gh pr view 250 --json title' }, text: '{}' }]),
    ],
    { 243: ISSUE_243, 250: { __typename: 'PullRequest', ...PR_250, closingIssuesReferences: { nodes: [] } } },
  )
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await clock.advance(1_000)
  const ui = await $.ui.mount({ plugin: 'session-deck', surface: 'desktop', ...BAND })
  expect(await ui.find({ type: 'Text', text: /^#250$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^#243$/ })).toBeDefined()
  await ui.unmount()
})

test('a conversation that points at nothing shows nothing, whatever its reminders say', async ($, on) => {
  const clock = world(on)
  github(on, [said('user', '<system-reminder>regra de #63 e #68</system-reminder> oi', 'u1')], { 63: ISSUE_243 })
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await clock.advance(1_000)
  const ui = await $.ui.mount({ plugin: 'session-deck', surface: 'desktop', ...BAND })
  expect(JSON.stringify(await ui.drawn())).not.toMatch(/issues\//)
  await ui.unmount()
})

test('the last reference a message makes is the one in view', () => {
  const user = (text: string) => ({ role: 'user' as const, text, commands: [] })
  expect(lastRefIn(user('olha https://github.com/acme/x/issues/12'))).toEqual({ number: 12, kind: 'issue', repo: 'acme/x' })
  expect(lastRefIn(user('o PR #250 e depois o issue 243'))).toEqual({ number: 243, kind: 'issue' })
  expect(lastRefIn(user('vê o #77'))).toEqual({ number: 77, kind: 'any' })
  expect(lastRefIn(user('custa R$ 10 e leva 5 min'))).toBeNull()
  // Claude's own words point at nothing; its gh commands do.
  expect(lastRefIn({ role: 'assistant', text: 'o #99 está ok', commands: [] })).toBeNull()
  expect(lastRefIn({ role: 'assistant', text: '', commands: [{ command: 'gh issue view 247 --json body', output: '' }] })).toEqual({
    number: 247,
    kind: 'issue',
  })
  expect(
    lastRefIn({ role: 'assistant', text: '', commands: [{ command: 'gh pr create --title x', output: 'https://github.com/o/r/pull/9\n' }] }),
  ).toEqual({ number: 9, kind: 'pr', repo: 'o/r' })
  expect(lastRefAcross([user('#10'), user('nada'), user('#11'), user('ok')])).toEqual({ number: 11, kind: 'any' })
  expect(sameRef({ number: 1, kind: 'pr' }, { number: 1, kind: 'any' })).toBe(true)
  expect(issueInTitle('feat: x (#243)')).toBe(243)
  expect(issueInTitle('feat: x')).toBeNull()
  expect(clip('abcdef', 4)).toBe('abc…')
})

test('every pull request of the issue shows, oldest first, linked or named in the title', async ($, on) => {
  const clock = world(on)
  const linked = { number: 270, title: 'fix: ajuste final', url: 'https://github.com/o/r/pull/270', state: 'MERGED', isDraft: false }
  github(
    on,
    [said('user', 'issue #243', 'u1')],
    { 243: { ...ISSUE_243, closedByPullRequestsReferences: { nodes: [linked] } } },
    // The search may answer out of order, repeat one, or bring one that only mentions it.
    [linked, PR_250, { number: 300, title: 'chore: cita #243 de passagem', url: 'https://github.com/o/r/pull/300', state: 'OPEN', isDraft: false }],
  )
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await clock.advance(1_000)
  const ui = await $.ui.mount({ plugin: 'session-deck', surface: 'desktop', ...BAND })
  const drawn = JSON.stringify(await ui.drawn())
  expect(drawn.indexOf('pull/250')).toBeGreaterThan(-1)
  expect(drawn.indexOf('pull/270')).toBeGreaterThan(drawn.indexOf('pull/250'))
  expect(drawn.split('pull/270')).toHaveLength(2)
  expect(drawn).not.toMatch(/pull\/300/)
  expect(drawn).toMatch(/PR com merge/)
  await ui.unmount()
})

test('a pull request in view brings its siblings: the other PRs of its issue', async ($, on) => {
  const clock = world(on)
  const sibling = { number: 260, title: 'feat: segunda parte (#243)', url: 'https://github.com/o/r/pull/260', state: 'OPEN', isDraft: false }
  github(
    on,
    [said('user', 'veja o PR 260', 'u1')],
    { 243: ISSUE_243, 260: { __typename: 'PullRequest', ...sibling, closingIssuesReferences: { nodes: [] } } },
    [sibling, PR_250],
  )
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await clock.advance(1_000)
  const ui = await $.ui.mount({ plugin: 'session-deck', surface: 'desktop', ...BAND })
  expect(await ui.find({ type: 'Text', text: /^#243$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^#250$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^#260$/ })).toBeDefined()
  await ui.unmount()
})

test('from a pull request GitHub links to its issue, the issue brings every PR, those named or not', async ($, on) => {
  const clock = world(on)
  const draft = { number: 255, title: 'chore: o mod no repositório', url: 'https://github.com/o/r/pull/255', state: 'OPEN', isDraft: true }
  const closed = { number: 257, title: 'test: PR 2 (#247)', url: 'https://github.com/o/r/pull/257', state: 'CLOSED', isDraft: false }
  const issue = { __typename: 'Issue', number: 247, title: 'compartilhar o mod', url: 'https://github.com/o/r/issues/247', parent: null }
  github(
    on,
    [said('user', 'veja o PR 257', 'u1')],
    {
      247: { ...issue, closedByPullRequestsReferences: { nodes: [draft, closed] } },
      257: { __typename: 'PullRequest', ...closed, closingIssuesReferences: { nodes: [issue] } },
    },
    [closed],
  )
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await clock.advance(1_000)
  const ui = await $.ui.mount({ plugin: 'session-deck', surface: 'desktop', ...BAND })
  expect(await ui.find({ type: 'Text', text: /^#247$/ })).toBeDefined()
  // The draft has no "(#247)" in its title: it comes through GitHub's link alone.
  expect(await ui.find({ type: 'Text', text: /^#255$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^#257$/ })).toBeDefined()
  const drawn = JSON.stringify(await ui.drawn())
  expect(drawn).toMatch(/PR em rascunho/)
  expect(drawn).toMatch(/PR fechada/)
  await ui.unmount()
})

// Where the focus mark sits: the key of the row whose title is drawn at full strength.
const focusedRow = (drawn: unknown) => {
  const found: string[] = []
  const walk = (n: unknown) => {
    if (n === null || typeof n !== 'object') {
      return
    }
    const node = n as { props?: Record<string, unknown>; children?: unknown[] }
    const key = node.props?.key
    if (node.props?.backgroundColor === 'userMessageBackground' && typeof key === 'string') {
      found.push(key)
    }
    for (const c of node.children ?? []) {
      walk(c)
    }
  }
  walk(drawn)

  return found
}

test('the pull request in focus is the row highlighted, and its icon pulses', async ($, on) => {
  const clock = world(on)
  const sibling = { number: 260, title: 'feat: segunda parte (#243)', url: 'https://github.com/o/r/pull/260', state: 'OPEN', isDraft: false }
  github(
    on,
    [said('user', 'veja o PR 260', 'u1')],
    { 243: ISSUE_243, 260: { __typename: 'PullRequest', ...sibling, closingIssuesReferences: { nodes: [] } } },
    [sibling, PR_250],
  )
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await clock.advance(1_000)
  const ui = await $.ui.mount({ plugin: 'session-deck', surface: 'desktop', ...BAND })
  const drawn = await ui.drawn()
  expect(focusedRow(drawn)).toEqual(['pr-260'])
  // The pull request's icon stays as Lucide draws it; the issue's center dot breathes.
  const json = JSON.stringify(drawn)
  expect(json.split('<animate')).toHaveLength(2)
  expect(json).toMatch(/r=\\"10\\"\/><circle cx=\\"12\\" cy=\\"12\\" r=\\"1\\"><animate/)
  // A rule parts the usage line from the tree.
  expect(json).toMatch(/"key":"divider"/)
  await ui.unmount()
  const term = await $.ui.mount({ plugin: 'session-deck', surface: 'terminal', ...BAND })
  expect(await term.find({ type: 'Text', text: /^● #260$/ })).toBeDefined()
  expect(JSON.stringify(await term.drawn())).toMatch(/segunda parte \(#243\)"?[^◂]{0,200}◂/)
  await term.unmount()
})

test('a branch the session checks out or pushes puts its pull request in focus', async ($, on) => {
  const clock = world(on)
  const sibling = { number: 260, title: 'feat: segunda parte (#243)', url: 'https://github.com/o/r/pull/260', state: 'OPEN', isDraft: false }
  github(
    on,
    [
      said('user', 'issue #243', 'u1'),
      said('assistant', 'vou para a branch', 'a1', [{ tool: 'Bash', tool_use_id: 't', input: { command: 'git checkout -b feat/243-segunda-parte' }, text: '' }]),
    ],
    { 243: ISSUE_243, 260: { __typename: 'PullRequest', ...sibling, closingIssuesReferences: { nodes: [] } } },
    [sibling, PR_250],
    { 'feat/243-segunda-parte': 260 },
  )
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await clock.advance(1_000)
  const ui = await $.ui.mount({ plugin: 'session-deck', surface: 'desktop', ...BAND })
  expect(await ui.find({ type: 'Text', text: /^#243$/ })).toBeDefined()
  expect(focusedRow(await ui.drawn())).toEqual(['pr-260'])
  await ui.unmount()
})

test('past four pull requests the tree shows three: the newest live ones and a count of the rest', async ($, on) => {
  const clock = world(on)
  const pr = (number: number, state: string) => ({ number, title: `pr ${number} (#243)`, url: `https://github.com/o/r/pull/${number}`, state, isDraft: false })
  github(on, [said('user', 'issue #243', 'u1')], { 243: ISSUE_243 }, [pr(201, 'OPEN'), pr(202, 'CLOSED'), pr(203, 'MERGED'), pr(204, 'OPEN'), pr(205, 'CLOSED')])
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })
  await clock.advance(1_000)
  const ui = await $.ui.mount({ plugin: 'session-deck', surface: 'desktop', ...BAND })
  const drawn = JSON.stringify(await ui.drawn())
  for (const n of [201, 203, 204]) {
    expect(drawn).toMatch(new RegExp(`pull/${n}`))
  }
  expect(drawn).not.toMatch(/pull\/202|pull\/205/)
  expect(await ui.find({ type: 'Text', text: /^\+2 PRs$/ })).toBeDefined()
  expect(drawn).toMatch(/pulls\?q=/)
  await ui.unmount()
})

test('git commands name the branch they move to or push', () => {
  const run = (command: string, output = '') => lastRefIn({ role: 'assistant', text: '', commands: [{ command, output }] })
  expect(run('git checkout feat/12-x')).toEqual({ number: 0, kind: 'branch', branch: 'feat/12-x' })
  expect(run('git switch -c fix/9-y')).toEqual({ number: 0, kind: 'branch', branch: 'fix/9-y' })
  expect(run('git checkout -- hooks/lib.ts')).toBeNull()
  expect(run('git push -u origin feat/12-x')).toEqual({ number: 0, kind: 'branch', branch: 'feat/12-x' })
  expect(run('git push', 'To github.com:o/r.git\n   1a2b3c4..5d6e7f8  feat/12-x -> feat/12-x\n')).toEqual({ number: 0, kind: 'branch', branch: 'feat/12-x' })
  // A bare push that printed nothing names no branch.
  expect(run('git push')).toBeNull()
  expect(pushedBranch('origin HEAD:refs/heads/epic/7', '')).toBe('epic/7')
  expect(sameRef({ number: 0, kind: 'branch', branch: 'a' }, { number: 0, kind: 'branch', branch: 'a' })).toBe(true)
  expect(sameRef({ number: 0, kind: 'branch', branch: 'a' }, { number: 0, kind: 'branch', branch: 'b' })).toBe(false)
})

test('a command written inside text is not one that ran', () => {
  const run = (command: string) => lastRefIn({ role: 'assistant', text: '', commands: [{ command, output: '' }] })
  // A heredoc that writes a script or a test.
  expect(run("cat > t.ts <<'EOF'\nrun('git checkout -b feat/243-x')\ngh pr view 12\nEOF")).toBeNull()
  expect(run('python3 - <<PY\ns = "git push -u origin feat/12-x"\nPY')).toBeNull()
  // A commit message, a PR body, a python -c.
  expect(run('git commit -m "segue o git checkout main e o gh pr view 99"')).toBeNull()
  expect(run("gh pr create --title x --body 'veja gh issue view 77'")).toBeNull()
  expect(run(`python3 -c "print('git switch -c fix/1')"`)).toBeNull()
  // What runs around the text still counts.
  expect(run("cat > f <<'EOF'\ngit checkout nada\nEOF\ngit push -u origin feat/1-y")).toEqual({ number: 0, kind: 'branch', branch: 'feat/1-y' })
  expect(run('git add . && git commit -m "x" && gh pr view 255 --json title')).toEqual({ number: 255, kind: 'pr' })
})

test('past four, the pull requests kept are the one in focus, then by status, newest first', () => {
  const p = (number: number, state: string, isDraft = false) => ({ number, state, isDraft })
  const all = [p(1, 'OPEN'), p(2, 'CLOSED'), p(3, 'MERGED'), p(4, 'OPEN', true), p(5, 'CLOSED')]
  expect(prsToShow(all, null)).toEqual({ shown: [p(1, 'OPEN'), p(4, 'OPEN', true), p(3, 'MERGED')], hidden: 2 })
  expect(prsToShow(all, 2)).toEqual({ shown: [p(1, 'OPEN'), p(4, 'OPEN', true), p(2, 'CLOSED')], hidden: 2 })
  expect(prsToShow(all.slice(0, 2), null)).toEqual({ shown: all.slice(0, 2), hidden: 0 })
})

test('pull requests show waiting for review, then draft, then merged, then closed', () => {
  const p = (number: number, state: string, isDraft = false) => ({ number, state, isDraft })
  const four = [p(1, 'CLOSED'), p(2, 'MERGED'), p(3, 'OPEN', true), p(4, 'OPEN')]
  expect(prsToShow(four, null)).toEqual({ shown: [p(4, 'OPEN'), p(3, 'OPEN', true), p(2, 'MERGED'), p(1, 'CLOSED')], hidden: 0 })
  const twoOpen = [p(6, 'OPEN'), p(5, 'CLOSED'), p(2, 'OPEN')]
  expect(prsToShow(twoOpen, null).shown.map(x => x.number)).toEqual([2, 6, 5])
})
