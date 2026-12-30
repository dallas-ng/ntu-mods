# Deployment

Only the settings that live outside this repository. Everything else is in `package.json`, `wrangler.jsonc`, `archive/wrangler.jsonc`, `scripts/deploy.mjs` and `.github/workflows/`.

## Workers Builds (dashboard: `ntu-mods`, Settings, Builds)

- Production: build `node --run build:production` (`pnpm` would install dev dependencies first), deploy `pnpm run deploy`.
- Previews: build `pnpm build`, preview `pnpm deploy:preview`.
- Variables: listed in, and checked by, `scripts/deploy-checks.mjs`. Previews need only the required ones.
- Surgical cache purging (`cross_version_cache: true` in `wrangler.jsonc`): set the same random >=16-char `CACHE_PURGE_TOKEN` as a Worker secret (`npx wrangler secret put CACHE_PURGE_TOKEN`) and as a required Workers Builds variable on both `ntu-mods` and `ntu-mods-archive` so deploys purge only changed tags and path prefixes via `POST /api/cache-purge`.
- Previews do not inherit production secrets. Add them with `npx wrangler preview base-config secret put <NAME>`.
- Keep Cloudflare Access on for Preview URLs; it is what keeps them private.
- Workers Paid is required: the build emits about 69k files.

## Pipelines

`pipelines/registry.json` lists every way data gets into the site, and `pnpm pipelines list` prints it. `/cmd` turns each one on or off and starts it. Adding a pipeline or changing its schedule, source or checks takes a pull request.

- The site starts the refreshes at its first check after they are due, and once more when NTU's vacancy page lists new indexes. That and the "Run now" buttons need a Worker secret, `GITHUB_RUN_TOKEN`: a fine-grained token for this repository with read and write access to Actions, nothing else. Without it GitHub's own schedule starts them, hours late.
- Each run first asks `ntumods.com/api/pipelines` if it is on, and does nothing when that cannot be read.

## Undoing bad data

1. On GitHub, open the merged data pull request, press Revert, and merge the pull request it opens. Merging rebuilds the site with the previous data.
2. The next refresh opens a pull request with the same data again for as long as NTU shows it. Leave it unmerged, or turn that pipeline off on `/cmd`.

Course data on `/cmd` says In step for each semester once everything is back, within half an hour of the last build.

## Vacancy history backup

NTU never shows an old vacancy count again, so each Monday morning the whole history is copied to this repository's `backups` release. The last 8 copies are kept. It is public, like the numbers it holds.

- To put lost rows back, download a copy, then run `node scripts/vacancy-backup.mjs --to-sql <file> > restore.sql` and `npx wrangler d1 execute DB --remote --file restore.sql`. Rows still there are left alone.
- A backup that lacks rows of the last one fails and saves nothing. If you removed them on purpose, run it once from GitHub with "accept_drop" ticked.

## Pipeline alerts

At 8:30am, then every half hour from 9am to 10pm, the site checks each pipeline in `pipelines/registry.json`, starts the refreshes that are due and emails what broke, then again each week until it is fixed. A run that fails on GitHub shows on `/cmd` without an email, because GitHub already sends one: keep Actions failure emails on in your GitHub notification settings. It needs three Worker secrets, set with `npx wrangler secret put <NAME>`:

- `RESEND_KEY`: also used by the feedback form.
- `ALERT_EMAIL`: where alerts go.
- `GITHUB_READ_TOKEN`: a fine-grained token for this repository with read access to Actions and Pull requests.

Test it with "Send test email" under System on `/cmd`. If alerts stop, the daily "Check: Live site" workflow fails and GitHub emails you instead.

## Index Marketplace

Its rules, dates and limits are in `src/lib/swap/config.ts`, where a new semester gets its dates; its logic is in `src/lib/server/swap/`.

- It has its own database, `ntu-mods-swaps`, which holds personal data. Put a schema change in a new migration and run `npx wrangler d1 migrations apply SWAPS_DB --remote`.
- Secrets, set with `npx wrangler secret put <NAME>`: `SWAP_SECRET`, `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY`, `TELEGRAM_CLIENT_ID` and `TELEGRAM_CLIENT_SECRET`. Never replace `SWAP_SECRET`: every account would get a new id, and links in sent emails would stop working.
- The Telegram ones come from the Login Widget settings of the bot in [@BotFather](https://t.me/BotFather), which must allow `https://ntumods.com/index-swap/telegram`.
- Email goes out from `swap@ntumods.com` through Cloudflare Email Sending. Its records sit on `cf-bounce.ntumods.com`, apart from Resend's.
- To switch it off, set the secret `INDEX_SWAP_DISABLED` to any value: the job stops, and sign-in and every change answer 503. The board still reads. Delete the secret to switch it back on.
- `activity_log` is kept for good. Do not delete from it.
- A request to delete an account before the automatic date is handled by hand.

Run these with `npx wrangler d1 execute SWAPS_DB --remote --command "..."`. Addresses are personal data: keep the output to yourself.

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

## Cloudflare zone

- AI agents or crawlers blocked? The cause is bot handling, not `robots.txt`. Keep Bot Fight Mode and "Block AI bots" off, with no WAF rule challenging `cf.client.bot`.
- `Accept: text/markdown` on a page URL is served by two URL Rewrite Rules (`/` to `/index.md`, other pages to `<path>.md`) plus a `Vary: Accept` response header rule. When adding a page with no `.md` file, or a redirect, exclude its path in the second rule.

## Public logs

GitHub Actions logs are public. Keep Cloudflare values in environment secrets and pipe output that can print infrastructure IDs through `sed -E -f scripts/ci/redact-log.sed`.
