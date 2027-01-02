# Deployment

Only what is not in the code.

## Workers Builds (dashboard: `ntu-mods`, Settings, Builds)

- Production: build `node --run build:production` (`pnpm` would install dev dependencies first), deploy `pnpm run deploy`.
- Previews: build `pnpm build`, preview `pnpm deploy:preview`.
- Variables: listed in, and checked by, `scripts/deploy-checks.mjs`. Previews need only the required ones.
- `CACHE_PURGE_TOKEN` (random, 16+ characters): the same value as a Worker secret and a Workers Builds variable, on both `ntu-mods` and `ntu-mods-archive`.
- Previews do not inherit production secrets. Add them with `npx wrangler preview base-config secret put <NAME>`.
- Keep Cloudflare Access on for Preview URLs; it is what keeps them private.
- Workers Paid is required: the build emits about 69k files.
- To save Workers Builds minutes, exclude `docs/**`, `tests/**`, `e2e/**`, `scraper/**`, `README.md`, `AGENTS.md`, `CLAUDE.md`, `CONTRIBUTING.md`, `SECURITY.md` and `CODE_OF_CONDUCT.md` in Build Watch Paths (never exclude `*.md`, which also matches `content/articles/*.md`).
- Set up billing email alerts in the Cloudflare dashboard. Avoid a hard Workers Spending Limit unless you accept downtime: hitting it rejects all Worker requests and crons across the account with error 1103 (and does not cover D1, R2 or Email).

## Pipelines

`/cmd` turns each one on or off and starts it. Starting them needs the Worker secret `GITHUB_RUN_TOKEN`: a fine-grained token for this repository with read and write access to Actions only. Without it GitHub's own schedule starts them, hours late.

## Undoing bad data

1. On GitHub, open the merged data pull request, press Revert, and merge the pull request it opens. Merging rebuilds the site with the previous data.
2. The next refresh opens a pull request with the same data again for as long as NTU shows it. Leave it unmerged, or turn that pipeline off on `/cmd`.

## Vacancy history backup

Saved by the site each Monday to the private R2 bucket `ntu-mods-backups`, one file per semester (`vacancy-history-<sem>-<timestamp>.csv.gz`); the last 8 per semester are kept (older whole-DB legacy files are left untouched). Finished semesters are pruned from D1 once their backup is verified and the current semester has rows of its own (including after a restore).

- The bucket must exist before a deploy (`npx wrangler r2 bucket create ntu-mods-backups`), and must never get a public address. List its files in the dashboard.
- To put lost rows back, download a copy (`npx wrangler r2 object get ntu-mods-backups/<file> --remote --file <file>`), then run `npx tsx scripts/vacancy-restore.mts <file> > restore.sql` and `npx wrangler d1 execute DB --remote --file restore.sql`. Rows still there are left alone.
- A backup that lacks rows of the last one is refused and emailed. If you removed them on purpose, put an object named `accept-drop` in the bucket (`echo yes | npx wrangler r2 object put ntu-mods-backups/accept-drop --remote --pipe`); the next backup uses it up, so add it again if that one fails for another reason.

## Pipeline alerts

The site emails what broke. A run that fails on GitHub is emailed by GitHub instead: keep Actions failure emails on in your notification settings. Worker secrets:

- `RESEND_KEY`: also used by the feedback form.
- `ALERT_EMAIL`: where alerts go.
- `GITHUB_READ_TOKEN`: a fine-grained token for this repository with read access to Actions and Pull requests.

Test it with "Send test email" under System on `/cmd`. If alerts stop, the daily "Check: Live site" workflow fails and GitHub emails you instead.

## Index Marketplace

Dates and limits: `src/lib/swap/config.ts`. Database `SWAPS_DB` holds personal data: never print addresses.

- Schema change: new migration, then `npx wrangler d1 migrations apply SWAPS_DB --remote`.
- Never replace `SWAP_SECRET`: every account gets a new id and links in sent emails break.
- The @BotFather login must allow `https://ntumods.com/index-swap/telegram`.
- Off switch: set the secret `INDEX_SWAP_DISABLED` to any value.
- Never delete from `activity_log`.

```sql
-- Block. Live matches expire on their own.
UPDATE students SET blocked_at = unixepoch() * 1000 WHERE email = 'x@e.ntu.edu.sg';
UPDATE requests SET status = 'cancelled' WHERE status IN ('open', 'stale')
  AND student_id = (SELECT id FROM students WHERE email = 'x@e.ntu.edu.sg');

-- Unblock. Reports go too, or the next one blocks them again.
DELETE FROM contact_log WHERE kind <> 'contact'
  AND student_id = (SELECT id FROM students WHERE email = 'x@e.ntu.edu.sg');
UPDATE students SET blocked_at = NULL WHERE email = 'x@e.ntu.edu.sg';
```

## Cloudflare zone

- AI agents or crawlers blocked? The cause is bot handling, not `robots.txt`. Keep Bot Fight Mode and "Block AI bots" off, with no WAF rule challenging `cf.client.bot`.
- Keep **Speed Brain** off (Speed > Optimization > Content Optimization). Speed Brain injects `Speculation-Rules: "/cdn-cgi/speculation"`, which makes Chrome send `Sec-Purpose: prefetch` on link click, and Cloudflare refuses every one for Workers requests with `503` (`cf-speculation-refused`), stalling or slowing navigations.
- `Accept: text/markdown` on a page URL is served by two URL Rewrite Rules (`/` to `/index.md`, other pages to `<path>.md`) plus a `Vary: Accept` response header rule. When adding a page with no `.md` file, or a redirect, exclude its path in the second rule.
- The legacy `MODULE_DATA` KV namespace can be deleted from the dashboard if still present.

## Public logs

GitHub Actions logs are public. Keep Cloudflare values in environment secrets and pipe output that can print infrastructure IDs through `sed -E -f scripts/ci/redact-log.sed`.
