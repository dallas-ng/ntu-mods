# Index Marketplace

Part of [NTUMods](../README.md). A student posts "I hold index A, I would take B, C or D"; a cron job matches two students who each hold what the other wants; both accept, then each sees the other's Telegram username, or their email if they have not connected Telegram. The swap itself happens in STARS. A request stays within one module, since STARS only swaps indexes of the same module; the server refuses anything else.

The page is `/index-marketplace` (`/index-swap` redirects there), hidden until `INDEX_SWAP_LIVE` in [config.ts](../src/lib/swap/config.ts). API routes are in `src/astro/pages/api/swaps/`, logic in `src/lib/server/swap/`, shapes in [types.ts](../src/lib/swap/types.ts). The Browse tab groups the board by module ([board-view.ts](../src/lib/swap/board-view.ts)) and lists the student's own modules first (their timetable and watched modules, with or without offers; modules with one index are left out, `oneIndex` in `modules.json`; a toggle leaves the timetable ones out, `swapsFromTimetable`; both it and `watchedModules` are saved in the browser and send no email). Every index number there shows its classes on hover or tap, next to the student's own ([index-peek.tsx](../src/components/swap/index-peek.tsx)), and "See all indexes" opens the module page's table and timetable in a dialog ([indexes-dialog.tsx](../src/components/swap/indexes-dialog.tsx)), where Swap goes on to the full form. The student's own request says "You have" with a "Your post" chip, and an index they asked for has a "You want this" chip; both have a "My swaps" button in place of Swap. They are from `/me` so they show before the cached board catches up. Its `level` and `school` filters are in the URL; the search text is not. Its Swap button posts from a dialog ([swap-dialog.tsx](../src/components/swap/swap-dialog.tsx)) without leaving the tab; a module has one live request at a time (`idx_requests_live`), since a student holds one of its indexes: another want is added to it (`add`, also while it is matched, for if that swap does not happen), and one for a different index replaces it (`replace`), once the student has said which index they hold. A match waiting for an answer is asked about first ([answer-first.tsx](../src/components/swap/answer-first.tsx)), then the student is back where they were; someone new signs in and sets up (settings and consent) in the same dialog, then is back at the swap they picked. Signing in for a first swap shows the settings on the way even to an account that set up before. That form is a dialog of its own ([request-dialog.tsx](../src/components/swap/request-dialog.tsx)), opened over either tab by "New swap request" or by a `?have=&want=` link: it holds sign-in, a match to answer first and what happens next, and keeps what was filled in when closed. Edit on a waiting request opens it with `edit`, and saving posts with `replace`. Share on an open request (also shown once it is posted) copies a link: `/index-swap/<code>/<have>/<want>-<want>` ([share.ts](../src/lib/swap/share.ts)), rendered on demand so that each has its own preview tags and picture (`/og` before the path and `.png` after it, `swapCard` in [cards.ts](../src/lib/og/cards.ts)). It names indexes only, all checked against the course files. People go on to `?offer=&for=`, which opens the Swap dialog from the other side, or My swaps for a swap they already have. My swaps only lists what exists. Data is in its own D1 database (`SWAPS_DB`, [db/swaps-migrations](../db/swaps-migrations/0001_init.sql)) apart from the site's own.

## Phases

Dates are per semester in `SWAP_DATES`, durations in `SWAP_TIMING` ([config.ts](../src/lib/swap/config.ts)). For a new semester, add its entry there: nothing else changes. One without an entry takes its dates from the academic calendar (`SWAP_DEFAULT_DAYS` around teaching week 1).

| Phase      | 2026_2           | What works                                                  |
| ---------- | ---------------- | ----------------------------------------------------------- |
| `closed`   | before 30 Dec    | browsing                                                    |
| `early`    | 30 Dec to 10 Jan | sign-in, requests, matching, accepting, vacancy emails      |
| `add_drop` | 11 to 24 Jan     | the same, and swapping in STARS, so `completed` is accepted |
| `ended`    | after 24 Jan     | sign-in, cancel, answer or report a match                   |

A match made in `early` has 48 hours to be accepted instead of 24, as fewer students check their email before term; the posted dialog says so, and the match card shows the time left. Once both accept, we ask whether they swapped at the end of 12 Jan rather than a day later, since nobody can swap before add/drop, and silence counts as a yes at the end of 13 Jan (`earlySwapsUntil`). Until add/drop the accepted card shows "Swap from 11 Jan" instead of a countdown, with Swap done disabled. From the first day of add/drop the times below apply ([phase.ts](../src/lib/swap/phase.ts), `acceptBy` and `askAt`).

## Match lifecycle

`proposed` (24 hours, 48 before add/drop, never past the end of add/drop) becomes `accepted` when both accept; `autoAccept` accepts a side at match time. A proposed match can be `declined`. When its time runs out it is `expired`: a side that did not answer becomes `stale` until reopened, the other side reopens. The same two requests are never proposed twice. Three different reporters block an account.

After a swap that either side confirmed (not one assumed from silence), My swaps offers to go on from the new index to the choices ranked above it ([next-swap.tsx](../src/components/swap/next-swap.tsx)). It is an ordinary new request and sends no email; `undo` is refused until that request is cancelled.

Students tend to swap and not come back, so silence means "probably swapped". 24 hours after `accepted` the job sets `asked_at` and the page asks "did you swap?". After another 24 hours, and once the contact email is 48 hours old (it carries the links and says this), no answer closes the match as `completed` with `assumed = 1`: both requests are `done` and nothing is counted as taken. If that email never went out (off, capped or failing), the match stays asked until someone answers. One run never does both.

| Answer                          | From                                    | Result                                                                             |
| ------------------------------- | --------------------------------------- | ---------------------------------------------------------------------------------- |
| `completed` (yes, we swapped)   | accepted, or assumed                    | counted as taken once                                                              |
| `waiting` (still arranging)     | accepted                                | at least 48 more hours                                                             |
| `failed` (they did not swap)    | accepted                                | both requests reopen                                                               |
| `no_reply` (they never replied) | accepted                                | the same, and their auto accept is held (`auto_hold`) until they next do something |
| `undo` (it did not happen)      | completed or failed, 7 days, swaps open | only my request reopens; a confirmed swap is uncounted once, whoever says it first |

A student who was asked is not matched, and cannot post or reopen until they answer; the page shows only the question. An unanswered proposed match also blocks posting and reopening. Auto accept counts only if the student did something (sign-in, a change, an email answer) in the last day, the first day of add/drop included, so it never pauses before that. Opening the page is not enough.

Matching takes the lowest sum of the two sides' ranks, then the oldest request. It pairs from the requests in memory, not from a SQL self-join: two popular indexes make millions of pairs.

## Limits against collecting contacts

An address is only ever shown to someone who proved an NTU inbox and was accepted. These stop one such account from swapping with everyone to collect them (`SWAP_LIMITS` in [config.ts](../src/lib/swap/config.ts)):

- **5 students' contacts in 24 hours, 15 in 30 days.** The matcher enforces it (`pickMatches`, `left`): a student with no room is skipped, so nobody is matched with them for nothing. Matches still waiting for an answer count too, and giving up on a match makes no room. My swaps says when matching resumes (`contactLimit`).
- **20 new requests in 24 hours**, cancelled and replaced ones included.
- **The same two students are never matched twice on the same two indexes**, even with new requests, **and never again at all** once one has reported the other.
- **Three different reporters block an account.** Only a match both accepted can be reported, or accounts could block someone who never gave them a contact.

Contacts and reports are counted in `contact_log`, which has no foreign keys so that deleting an account does not reset them. A student's id is an HMAC of the address (`signIn`), so it is the same when they come back, and rotating `SWAP_SECRET` gives new accounts new ids. Rows go after 30 days.

We cannot check that anyone holds the index they claim, and one person with several NTU inboxes gets the limits once for each.

## Telegram

Everyone signs in with their NTU email. Connecting Telegram is optional and recommended, at set-up and in Swap settings: a match is then given the Telegram username and never the email (`contactOf` in [telegram.ts](../src/lib/server/swap/telegram.ts)). Removing it shows the email to current matches too, so the page asks first.

- The username is proven with [Telegram's login](https://core.telegram.org/widgets/login) (OpenID Connect, code flow with PKCE), never typed in. `POST /api/swaps/telegram` gives the address to open; Telegram returns to `/index-swap/telegram`, which posts the code to `telegram/finish`. That step is a page because the session cookie is `SameSite=Strict`. `state` is signed for one student and lasts an hour.
- We store the username and an HMAC of the account id, which is unique, so one Telegram account serves one student.
- A username is read once. Someone who changes theirs has to connect again; an account without one is told to add one.
- Someone hidden who emails a match shows their own address, so the contact panel and the email warn them.
- It is offered only when `TELEGRAM_CLIENT_ID` and `TELEGRAM_CLIENT_SECRET` are set. In dev without them, Connect gives you `@dev_student`.

## Activity log

`activity_log` keeps who did what, for analytics, and is never deleted: not by the purge, not with the account, and a trigger refuses `DELETE`. It holds the student's coded id, an action and ids, indexes or settings, never an address, name or Telegram username. The privacy page and set-up say so.

- Student actions: `log` is required by `studentMutation`, so a new route cannot leave it out. The list is `ActivityAction` in [activity.ts](../src/lib/server/swap/activity.ts). Failed changes and page views are not logged.
- `match` rows, one per side, come from triggers on `matches`, so the job's changes are in too. In D1 `meta.changes` counts rows written by triggers: use `RETURNING` to count matches.
- Rotating `SWAP_SECRET` gives everyone a new id, which splits their history.

## Email

The job runs every minute. Each student gets at most one email per run, holding everything due.

A student is emailed only when they have to act, get their partner's contact or can take a wanted index without a swap. Everything else (declined, expired, paused, did not swap, done) is on the page.

| Email            | To                                                               | Says                                                                   |
| ---------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `match_proposed` | whoever still has to accept                                      | what accepting, declining and doing nothing each lead to               |
| `vacancy_open`   | whoever has an open request wanting the index                    | the vacancies, and what to do if they get it or not                    |
| `match_accepted` | both, or on a manual accept only the one who did not just accept | the contact, a link per outcome with its result, and what silence does |

- Wording is in [swap/email.ts](../src/lib/server/swap/email.ts): one entry in `TEMPLATES` per kind. Keep every email clear on what each choice, and no choice, leads to. Senders, providers and the layout are shared with the feedback form in [server/email](../src/lib/server/email/send.ts).
- The outcome links go to `/index-marketplace/answer#<answer>.<token>` and answer without signing in. The token is an HMAC (`SWAP_SECRET`) over the match and side, so rotating the secret breaks sent links. The page takes the fragment off the address bar before analytics loads and sends nothing until a button is pressed (`POST /api/swaps/answer`; no GET, mail scanners open links).
- Vacancy emails have no setting, so the page says what they do: on the form, above the requests, beside an index we emailed about, and when cancelling. An `open` request covers the indexes it wants, and cancelling it stops them. One goes out when an index goes from full to having a vacancy, at most once a day per index, and is dropped if the request is no longer open.
- Match emails go on the next run and take a pending vacancy with them. Vacancy-only email waits until 15 minutes after the last one, and is dropped if unsent after 2 hours.
- 1000 emails a Singapore day, sign-in codes included. Vacancy-only emails stop at 60% and codes at 80%, so the rest is for matches.
- A network (coded IP address, or IPv6 /64) that leaves 60 codes unused in an hour gets no more until some age out. Signing in clears every code sent to that address, so students on campus Wi-Fi who finish do not count.
- A failed send is retried after 5 minutes, 3 attempts in all.

In dev no email is sent: the server log gives each subject and a file holding the text, sign-in code included. No Turnstile is needed. Requests and matching are open in dev before the real opening date. `pnpm db:seed-swaps` fills the local board with fake requests that accept any match. Sign in once, then add `--mine` to clear your own account and give it a match to answer, a request we emailed about and a past match; `--mine --all` adds an accepted match, a paused request and a declined match. To run the job at a chosen time (epoch milliseconds):

```bash
curl "http://localhost:4321/cdn-cgi/handler/scheduled?cron=*+0,14-23+*+*+*&time=1799632800000"
```

## Data and retention

Email, optional name and Telegram username, requests, matches, contacts given, reports and when they were last active, deleted 30 days after add/drop ends. A request to delete sooner is handled by hand by the owner. Accounts that never opted in go after a day. `contact_log` keeps coded ids for 30 days whatever happens to the account, and `activity_log` keeps them for good. Codes and session tokens are stored hashed. `index_stats` and `taken_swaps` are anonymous and kept. Nothing logs an address, code, name, Telegram username or token.

## Kill switch

The `INDEX_SWAP_DISABLED` secret (any value): the job does nothing and every change and sign-in answers 503. The board still reads. Set and remove it like [`MCP_DISABLED`](deployment.md#mcp-server).

## Going live

1. Done 30 Dec 2026: the `ntu-mods-swaps` database, in Asia Pacific.
2. Done 30 Dec 2026: `0001_init.sql` applied to it. It is live now, so put later changes in a new migration and run `npx wrangler d1 migrations apply SWAPS_DB --remote`.
3. Done 30 Dec 2026: the Turnstile widget for ntumods.com, and the secrets `SWAP_SECRET`, `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY`. Do not replace `SWAP_SECRET`: accounts would get new ids.
4. For Telegram, create a bot with [@BotFather](https://t.me/BotFather), open its Login Widget settings, allow `https://ntumods.com/index-swap/telegram`, and set the secrets `TELEGRAM_CLIENT_ID` and `TELEGRAM_CLIENT_SECRET`. Connect a real account before launch: this has only been tested against a stand-in.
5. Done 30 Dec 2026: Cloudflare Email Sending for ntumods.com (`swap@`). Its records sit on `cf-bounce.ntumods.com`, apart from Resend's.
6. Deploy, send a code to a real NTU inbox (check spam), and check SPF, DKIM and DMARC pass in its headers.
7. Done 30 Dec 2026: `INDEX_SWAP_LIVE`, then `SWAP_BANNER_LIVE`, which puts its banner on every page until swaps close.

Until then the deployed site has an empty board and sign-in "not ready".

## SQL

Run with `npx wrangler d1 execute SWAPS_DB --remote --command "..."`. Addresses are personal data: keep the output to yourself.

```sql
-- What students did, per day.
SELECT date(at / 1000, 'unixepoch', '+8 hours') AS day, action,
  json_extract(detail, '$.action') AS what, json_extract(detail, '$.status') AS status,
  COUNT(*) AS times, COUNT(DISTINCT student_id) AS students
FROM activity_log GROUP BY 1, 2, 3, 4 ORDER BY day DESC, times DESC;

-- Everyone who has registered. The address is there until the account goes.
SELECT l.student_id, s.email, MIN(l.at) AS registered_at
FROM activity_log l LEFT JOIN students s ON s.id = l.student_id
WHERE l.action = 'registered' GROUP BY l.student_id ORDER BY registered_at;

-- Who has been given the most contacts, and how many reports they have.
SELECT s.email, SUM(l.kind = 'contact') AS contacts, SUM(l.kind <> 'contact') AS reports
FROM contact_log l LEFT JOIN students s ON s.id = l.student_id
GROUP BY l.student_id ORDER BY contacts DESC LIMIT 20;

-- Block, and cancel what is waiting (live matches then expire on their own).
UPDATE students SET blocked_at = unixepoch() * 1000 WHERE email = 'x@e.ntu.edu.sg';
UPDATE requests SET status = 'cancelled' WHERE status IN ('open', 'stale')
  AND student_id = (SELECT id FROM students WHERE email = 'x@e.ntu.edu.sg');

-- Unblock. Their reports go too, or the next one blocks them again.
DELETE FROM contact_log WHERE kind <> 'contact'
  AND student_id = (SELECT id FROM students WHERE email = 'x@e.ntu.edu.sg');
UPDATE students SET blocked_at = NULL WHERE email = 'x@e.ntu.edu.sg';
```
