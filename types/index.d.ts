// How full the context window is, as the last measurement left it.
export type Reading = { tokens: number; window: number; percent: number }

// One of the account's usage windows: `five_hour`, `seven_day`, or another
// kind a gateway reports, such as `spend_limit`.
export type UsageWindow = { kind: string; percentUsed: number; resetsAt?: string }

// The last main-thread turn: when it ended and how it used the prompt cache.
export type Turn = { at: number; read: number; wrote: number; fresh: number }

// An issue as the tree shows it.
export type IssueRef = { number: number; url?: string; title?: string }

// The issue the conversation points at and, once gh answers, its parent.
export type Issue = IssueRef & { parent?: IssueRef }

// A pull request of that issue: open, merged or closed, and whether it is a draft.
export type PullRequest = { number: number; url: string; title?: string; state: 'OPEN' | 'MERGED' | 'CLOSED'; isDraft: boolean }

// What the conversation last pointed at: an issue or pull request by number
// ('any' for a bare #N), with its repository ("owner/name") when a link named
// it; or a branch the session checked out or pushed (kind 'branch', number 0),
// read as the pull request whose head it is.
export type Ref = { number: number; kind: 'issue' | 'pr' | 'any' | 'branch'; repo?: string; branch?: string }

// Where Clear & continue stands.
export type Flow = 'idle' | 'confirm' | 'summarizing' | 'clearing' | 'continuing'

declare module 'claude-code' {
  interface PluginState {
    'session-deck': {
      // The context window's fill; null before the first measurement.
      context: Reading | null
      // The account's usage windows; empty until the engine reports them.
      windows: UsageWindow[]
      // The last main-thread turn; null before one.
      turn: Turn | null
      // Moves every few seconds so the countdowns redraw.
      tick: number
      // The module instance that runs the ticker; a reload takes it over.
      ticker: string
      flow: Flow
      // Why the last Clear & continue stopped; empty otherwise.
      problem: string
      // The issue the conversation points at; null before one.
      issue: Issue | null
      // Every pull request of that issue, oldest first.
      prs: PullRequest[]
      // What the conversation last pointed at; null before anything.
      focus: Ref | null
      // The number of the item in focus once gh answered: the issue or one of its pull requests.
      focused: number | null
      // The newest transcript row already read.
      cursor: string
      // Whether the panel shows: /session-deck 1 and 0, kept across sessions.
      isShown: boolean
    }
  }
}
