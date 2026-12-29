# session-deck

A Claude Code mod that puts a session panel above the prompt:

- **Usage:** how much of the context window the conversation already fills (with a weather icon that darkens as it fills), the 5-hour and weekly limits with the time until they reset, whether the prompt cache is still warm, and a *Clear & continue* button.
- **Heading:** below a divider, the issue the conversation is about, its parent issue and its pull requests, each with its number (a link to GitHub) and title. The row in focus is highlighted.

![session-deck in VS Code: the usage line and, below the divider, the parent issue, the session's issue and its pull requests](docs/panel-vscode-1.1.2.png)

In the terminal:

```text
☁ 30%  295.8k/1M   5h 6% ↻3h40m   week 11% ↻1d 20h   cache warm 59m   [ Clear & continue ]
──────────────────────────────────────────────────────────────────────
○ #12 Session panel
└ ◉ #34 Show the conversation's issue
  ├ ● #45 Highlight the PR in focus ◂
  ├ ◌ #41 Tree with the parent and the PRs
  └ +2 PRs
```

## Install

```bash
claude plugin marketplace add Frasson-Ra/session-deck
claude plugin install session-deck@session-deck
```

Then run `/reload-plugins` or start a new session. It needs an authenticated `gh` (`gh auth status`), which is how the mod reads GitHub.

If you use another mod that shows session usage above the prompt, turn it off so you don't see the same information twice.

The prompt cache lasts 1 hour by default. If you don't use extended caching, switch it to 5 minutes in the mod's *Prompt cache lifetime* option, under `/plugin`.

## Show and hide

```text
/session-deck 0    hide the panel
/session-deck 1    show it again
/session-deck      flip it
```

`on` and `off` work too. The choice is kept across sessions; other sessions already open pick it up when they restart. While hidden, the mod makes no GitHub calls.

To turn the mod off entirely instead, run `claude plugin disable session-deck@session-deck`.

## Update

To get the latest version:

```bash
claude plugin marketplace update session-deck
claude plugin update session-deck@session-deck
```

## Develop

Clone the repository, change the mod and bump `version` in `.claude-plugin/plugin.json`. To test: `claude plugin validate .` and `claude plugin test .`.

## Clear & continue

The button summarizes the conversation, clears the session and starts a new one from the summary, without losing the thread. It asks for confirmation first and says whether the cache is warm (cheap) or cold (costs more). Nothing is cleared before the summary exists; if clearing fails, the summary goes to the clipboard.

## Where the issue and the PRs come from

From the conversation itself, not from the branch: each session shows what it is working on, even with several sessions open in the same folder. The most recent reference wins, among:

- a GitHub link to an issue or PR that you wrote;
- `issue 243`, `PR 250` or `#243` in your messages;
- a `gh issue ...` or `gh pr ...` command with a number that Claude ran, and the link a `gh issue create` or `gh pr create` returned;
- a `git checkout`, `git switch` or `git push` that Claude ran: the PR whose branch that is (via `gh pr list --head`). For a `git push` with no branch, the branch shown in the command's output.

Claude's own words and tagged blocks (reminders, pasted context) don't count.

With the number, the mod asks GitHub (via `gh api`) whether it is an issue or a PR and fetches the rest:

- **Issue:** its parent and its PRs, one per row, by status (waiting for review, then draft, then merged, then closed) and oldest first within a status: those GitHub links to the issue and those that name the issue in their title as `(#243)`. GitHub only links a PR to an issue when the PR targets the default branch. Up to 4 PRs, all of them show. With 5 or more, 3 show (the one in focus, then by status, newest first) followed by a `+N PRs` link to the search on GitHub.
- **PR:** the issue it closes or, failing that, the issue named in its title, and with it that issue's other PRs.

The item in focus is the most recent reference: the issue or one of the PRs. The conversation is read when you send a message, when Claude runs one of those commands and at the end of each turn. At the end of a turn the PRs are fetched again, to follow opening, "ready for review" and merging. A `/clear` empties the tree.

## Appearance

The whole panel uses six colors of its own, in tones that read on both dark and light themes: green `#1F9D55`, gray `#7D8590`, yellow `#C98A00`, orange `#D9622B`, red `#E0464E` and purple `#9A5CF0`. A color means the same thing in the usage line and in the tree.

The context and the 5-hour and weekly limits all follow one scale:

| Used | Color | Context icon |
|---|---|---|
| 0 to 24% | green | ☀ |
| 25 to 49% | gray | ☁ |
| 50 to 74% | yellow | ☂ |
| 75 to 89% | orange | ☇ |
| 90% or more | red | ↯ |

A warm cache shows in green and a cold one in yellow.

The icons carry the color: the parent in gray and the session's issue in green. A PR follows its state on GitHub: open in green, draft in gray, merged in purple and closed in red. The numbers, which are links, keep the standard link blue, and the titles sit beside them, cut with an ellipsis when space runs out.

In VS Code, the desktop app and mobile the icons are [Lucide](https://lucide.dev)'s (circle-dot-dashed for the parent, circle-dot for the issue, git-pull-request, git-pull-request-draft, git-merge and git-pull-request-closed; ISC license). The center dot of the issue's icon slowly blinks. The row in focus gets a subtle background and a highlighted title; its icon stays as Lucide draws it. A thin line separates the usage line from the tree.

The terminal draws no SVG and uses one-cell-wide symbols so the tree stays aligned: `○` parent, `◉` issue, `◌` draft, `●` open, `×` closed and `◆` merged. The row in focus has a bold title and `◂` at its end, and a line of `─` separates usage from the tree.

## License

[MIT](LICENSE).
