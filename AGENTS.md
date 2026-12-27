# Agent instructions

Astro + Cloudflare Workers site for NTU course data. Package manager: **pnpm**.

- `pnpm dev` seeds the local D1 on first run, adopts an existing unmarked database, and re-applies migrations when they change (`scripts/db/ensure-local.mjs`); `pnpm db:seed-local` rebuilds from scratch, resetting local-only tables such as walks.
- Every data source, schedule, data file and database write belongs to a pipeline in `pipelines/registry.json`, run with `pnpm pipeline run <id>`; `tests/policy/pipelines.test.ts` fails on anything else. Ask before adding a pipeline.
- `pipelines/formats.json` is the one description of every data file. Change it together with the TypeScript type of the same name; every run and CI check both.
- Each fact about the course data has one shared file. `tests/policy/shared-data-rules.test.ts` lists them and fails on a second copy.
- `src/data/api` on `main` is the master copy, and only `data-publish.yml` loads it into production D1. Never write to production D1, change Cloudflare settings or use the maintainer's Cloudflare login; ask before deploying or passing `--force`.
- Verify changes with `pnpm lint`, `pnpm test`, and `pnpm format:check`; policy rules live in `tests/policy/` and `.oxlintrc.json`.
- Current, past and upcoming semesters, and what each page does with them: [docs/semesters.md](docs/semesters.md).
- Cloudflare dashboard settings that are not in the repo: [docs/deployment.md](docs/deployment.md).
