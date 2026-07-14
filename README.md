# Verify Linked Linear Issue

A GitHub Action that fails a pull request check when the PR doesn't reference a
[Linear](https://linear.app) issue (e.g. `ENG-123`). It looks for the identifier in the
PR's title, body, branch name, and comments, and can optionally confirm the issue
actually exists via the Linear API.

## Usage

```yaml
name: Verify Linked Linear Issue

on:
  pull_request:
    types: [opened, edited, synchronize, reopened, ready_for_review]
  issue_comment:
    types: [created]

permissions:
  contents: read
  pull-requests: write
  issues: read
  statuses: write

jobs:
  verify:
    runs-on: ubuntu-latest
    steps:
      - uses: VBOTickets/verify-linked-linear-issue@v1
        with:
          github-token: ${{ github.token }}
          # Optional: confirms the matched issue actually exists in Linear.
          linear-api-key: ${{ secrets.LINEAR_API_KEY }}
```

No checkout step is needed — the action never reads repository files, only PR
metadata via the API.

The `issue_comment` trigger matters because linking an issue from *inside* Linear (as
opposed to putting the identifier in the PR title/body/branch) only adds a linkback
comment to the PR — it doesn't change the title, body, or branch, and doesn't fire a
`pull_request` event. Without also listening for `issue_comment`, the check just sits
at whatever result it had from the PR's last `pull_request`-triggered run until
something else (a new commit, a title edit) happens to rerun it. `issue_comment` also
fires for comments on plain issues and for this action's own comments — no workflow-level
guard is needed for that, the action detects and skips both cases itself.

`issue_comment` events don't carry a head SHA the way `pull_request`/`push` events do
(comments belong to an issue/PR *number*, not a commit), so GitHub Actions' own implicit
"job result becomes the check shown on the PR" behavior doesn't attach correctly for
runs triggered that way — you'd see a new, disconnected check appear rather than the
PR's existing check updating. To fix that, the action resolves the PR's real head SHA
itself and explicitly sets a commit status against it (see `update-commit-status`
below), so the same status updates correctly no matter which event triggered the run.

`pull-requests: write` is needed by default for the PR comment feature (see below) and
for the fallback `pulls.get` call on non-`pull_request` triggers; downgrade it to
`pull-requests: read` if you set `comment-on-failure: false`. `issues: read` is only
needed to list PR comments when `comments` is included in `search-in`. `statuses: write`
is needed for the commit status described above; omit it only if you set
`update-commit-status: false`. The common case of a `pull_request`-triggered run with
`search-in` limited to `title,body,branch` and both `comment-on-failure` and
`update-commit-status` set to `false` needs no extra permissions at all.

## Inputs

| Name | Default | Description |
| --- | --- | --- |
| `github-token` | `${{ github.token }}` | Token used to fetch PR data and comments when the triggering event's payload doesn't already contain them. |
| `pull-request-number` | `""` | PR number to check. By default resolved automatically from the triggering `pull_request` or `issue_comment` event; only set this to override that for other trigger types. |
| `linear-api-key` | `""` | Linear API key. When set, the matched issue is confirmed to exist via the Linear API. Pass via a secret. |
| `search-in` | `title,body,branch,comments` | Comma-separated PR fields to search, in priority order (first match wins). |
| `team-keys` | `""` | Comma-separated allow-list of Linear team-key prefixes (e.g. `ENG,DATA`). Recommended for precision — see [False positives](#false-positives) below. |
| `min-team-key-length` | `2` | Minimum letters in a team-key prefix when `team-keys` isn't set. |
| `fail-if-not-found` | `true` | Fail the action if no Linear issue reference is found. |
| `fail-on-verification-error` | `false` | Fail the action if the Linear API call itself errors (network/auth/rate-limit). An issue confirmed not to exist always fails regardless of this setting. On an inconclusive error, the commit status is set to success with a "verification inconclusive" description, so a stale failure never lingers. |
| `comment-on-failure` | `true` | Post a PR comment explaining why the check failed. See [PR comments](#pr-comments) below. |
| `update-commit-status` | `true` | Explicitly set a commit status on the PR's head SHA reflecting the result — needed for `issue_comment`-triggered runs to actually update the PR's check (see above). |
| `status-context` | `"Verify Linked Linear Issue"` | The context name shown for the commit status set by `update-commit-status`. |

## Outputs

| Name | Description |
| --- | --- |
| `found` | `true`/`false` — whether an identifier-shaped match was found. |
| `issue-id` | The matched Linear issue identifier (e.g. `ENG-123`), or empty string. |
| `source` | Which field the match came from: `title`, `body`, `branch`, or `comments`. |
| `verified` | `true`/`false` — whether the identifier was confirmed to exist via the Linear API. Always `false` when `linear-api-key` isn't provided. |
| `issue-url` | The Linear issue's URL. Only populated when verification succeeds. |

## PR comments

When `comment-on-failure` is enabled (the default), the action leaves a comment on the
PR explaining why the check failed — either no Linear issue reference was found, or
the matched identifier doesn't correspond to a real Linear issue — along with a
concrete suggestion for how to fix it. The comment carries a hidden marker so later
runs update that same comment instead of piling up a new one on every push, and it's
automatically deleted once an issue reference is found, including when verification
is inconclusive (a Linear API error with `fail-on-verification-error: false`). A
failure to post or delete the comment (e.g. missing `pull-requests: write`)
never affects the check's actual pass/fail result — it's only ever logged as a warning.

## False positives

The identifier pattern (`ENG-123`-shaped) also matches structurally similar non-Linear
tokens such as `ISO-8601`, `UTC-8`, or `CVE-2024`. A small built-in denylist (`AES`,
`COVID`, `CVE`, `GPT`, `HTTP`, `IEEE`, `ISO`, `MD`, `OAUTH`, `RFC`, `SHA`, `SSL`,
`TLS`, `UTC`, `UTF`) filters out the common cases, but setting `team-keys` to your
workspace's real team keys is the most precise option and bypasses the denylist
entirely.

## Development

To confirm Linear API behavior against a real workspace, dispatch the smoke test
with `gh workflow run linear-smoke.yml -f existing-issue-id=ENG-1`; it requires the
`LINEAR_API_KEY` repository secret and a bogus issue ID can be supplied with
`-f missing-issue-id=ZZZQ-999999`.

```sh
pnpm install
pnpm run typecheck
pnpm run lint
pnpm run test
pnpm run build   # bundles src/ into dist/index.js via @vercel/ncc
```

`dist/` is committed (GitHub Actions runs the bundled JS directly, with no install
step), so after any source change run `pnpm run build` and commit the updated `dist/`.
CI fails the build if `dist/` doesn't match a fresh build of the current source.

This repo dogfoods itself: `.github/workflows/verify-linear.yml` runs the action (via
`uses: ./`) against this repo's own pull requests. Live Linear API verification in
that workflow requires a `LINEAR_API_KEY` repository secret; without it, the
self-check still runs in pattern-matching-only mode.
