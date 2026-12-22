# Index swap

Part of [NTUMods](../README.md). A student posts "I hold index A, I would take B, C or D"; a cron job matches two students who each hold what the other wants; both accept, then each sees the other's email. The swap itself happens in STARS. Indexes may be in different modules: the server allows it and the page warns.

The page is `/index-swap`, hidden until `INDEX_SWAP_LIVE` in [config.ts](../src/lib/swap/config.ts). API routes are in `src/astro/pages/api/swaps/`, logic in `src/lib/server/swap/`, shapes in [types.ts](../src/lib/swap/types.ts). The Browse tab groups the board by module ([board-view.ts](../src/lib/swap/board-view.ts)) and keeps its preset (`show`), facets (`level`, `school`, `day`) and `sort` in the URL; the search text is not kept there. Data is in its own D1 database (`SWAPS_DB`, [db/swaps-migrations](../db/swaps-migrations/0001_init.sql)) so that `db:pull`, the data publish and previews never see it.

## Phases

From the newest semester's teaching week 1 ([phase.ts](../src/lib/swap/phase.ts)).

| Phase      | When                            | What works                                        |
| ---------- | ------------------------------- | ------------------------------------------------- |
| `closed`   | more than 6 weeks before week 1 | browsing                                          |
| `posting`  | from then to week 1             | sign-in, requests, watches, vacancy emails        |
| `matching` | weeks 1 and 2 (add/drop)        | the same, plus matching                           |
| `ended`    | after add/drop                  | sign-in, cancel, answer or report a match, delete |

## Match lifecycle

`proposed` (24 hours, never past the end of add/drop) becomes `accepted` when both accept; `autoAccept` accepts a side at match time. A proposed match can be `declined`. When its time runs out it is `expired`: a side that did not answer becomes `stale` until reopened, the other side reopens. The same two requests are never proposed twice. Three different reporters block an account.

Students tend to swap and not come back, so silence means "probably swapped". 24 hours after `accepted` the job sets `asked_at` and emails both "did you swap?". 24 hours after both emails were sent, no answer closes the match as `completed` with `assumed = 1`: both requests are `done`, nothing is counted as taken and nobody is emailed. If either email never went out (off, capped or failing), the match stays asked until someone answers. One run never does both.

| Answer                        | From                                    | Result                                                                             |
| ----------------------------- | --------------------------------------- | ---------------------------------------------------------------------------------- |
| `completed` (yes, we swapped) | accepted, or assumed                    | counted as taken once, the other side is told                                      |
| `waiting` (still arranging)   | accepted                                | asked again in 24 hours                                                            |
| `failed` (it fell through)    | accepted                                | both requests reopen                                                               |
| `undo` (it did not happen)    | completed or failed, 7 days, swaps open | only my request reopens; a confirmed swap is uncounted once, whoever says it first |

A student who was asked is not matched, and cannot post or reopen until they answer; the page shows only the question. An unanswered proposed match also blocks posting and reopening. Auto accept counts only if the student did something (sign-in, a change, an email answer) in the last 3 days, matching opening included.

Matching takes the lowest sum of the two sides' ranks, then the oldest request. It pairs from the requests in memory, not from a SQL self-join: two popular indexes make millions of pairs.

## Email

The job runs every minute. Each student gets at most one email per run, holding everything due.

- "Did you swap?" and "marked as done" carry links to `/index-swap/answer#<answer>.<token>` that answer without signing in. The token is an HMAC (`SWAP_SECRET`) over the match and side, so rotating the secret breaks sent links. The page takes the fragment off the address bar before analytics loads and sends nothing until a button is pressed (`POST /api/swaps/answer`; no GET, mail scanners open links).
- Match proposed and accepted go on the next run and take everything else pending with them.
- Other match news waits 10 minutes; all non-urgent email waits until 15 minutes after the last one.
- A vacancy alert is at most one per watch per 2 hours, and is dropped if unsent after 2 hours.
- 1000 emails a Singapore day, sign-in codes included. Vacancy-only emails stop at 60% and other non-urgent ones at 80%.
- A failed send is retried after 5 minutes, 3 attempts in all.

In dev, codes and emails are printed in the server log and no Turnstile is needed. `pnpm db:seed-swaps` fills the local board with fake requests that accept any match. To run the job at a chosen time (epoch milliseconds):

```bash
curl "http://localhost:4321/cdn-cgi/handler/scheduled?cron=*+0,14-23+*+*+*&time=1799632800000"
```

## Data and retention

Email, optional name, requests, matches, reports, watches and when they were last active, deleted 30 days after add/drop ends, or at once when the student deletes the account (live partners are reopened and told). A blocked student who deletes keeps only the address and the block until the purge. Accounts that never opted in go after a day. Codes and session tokens are stored hashed. `index_stats` and `taken_swaps` are anonymous and kept. Nothing logs an address, code, name or token.

## Kill switch

The `INDEX_SWAP_DISABLED` secret (any value): the job does nothing and every change and sign-in answers 503. The board still reads. Set and remove it like [`MCP_DISABLED`](deployment.md#mcp-server).

## Going live

1. `npx wrangler d1 create ntu-mods-swaps` and put the `database_id` in `wrangler.jsonc`. Do this before the first deploy with the binding: without an id, `wrangler deploy` tries to create a database of that name itself.
2. `npx wrangler d1 migrations apply SWAPS_DB --remote`.
3. Create a Turnstile widget for ntumods.com. Set the secrets `SWAP_SECRET` (`openssl rand -base64 32`), `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY`.
4. Enable Cloudflare Email Sending for ntumods.com (`swap@`), and check SPF, DKIM and DMARC still pass alongside Resend's records.
5. Add `"send_email": [{ "name": "SWAP_EMAIL" }]` to `wrangler.jsonc`, deploy, and send a code to a real NTU inbox (check spam).
6. Set `INDEX_SWAP_LIVE` and add a changelog entry.

Until then the deployed site has an empty board and sign-in "not ready".

## SQL

Run with `npx wrangler d1 execute SWAPS_DB --remote --command "..."`. Addresses are personal data: keep the output to yourself.

```sql
-- Block, and cancel what is waiting (live matches then expire on their own).
UPDATE students SET blocked_at = unixepoch() * 1000 WHERE email = 'x@e.ntu.edu.sg';
UPDATE requests SET status = 'cancelled' WHERE status IN ('open', 'stale')
  AND student_id = (SELECT id FROM students WHERE email = 'x@e.ntu.edu.sg');

-- Unblock. Their reports go too, or the next one blocks them again.
DELETE FROM reports WHERE reported_id = (SELECT id FROM students WHERE email = 'x@e.ntu.edu.sg');
UPDATE students SET blocked_at = NULL WHERE email = 'x@e.ntu.edu.sg';
```
