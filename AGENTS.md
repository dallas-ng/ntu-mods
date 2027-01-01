# Agent instructions

Astro + Cloudflare Workers site for NTU course data. Package manager: **pnpm**.

- `pnpm dev` builds the data files and creates or migrates the local D1. D1 holds only what the live site records (vacancies, walks, article views, pipeline switches); course data is read from the built files.
- Every data source, schedule, data file and database write belongs to a pipeline in `pipelines/registry.json`, run with `pnpm pipelines run <id>`; `tests/policy/pipelines.test.ts` fails on anything else. Ask before adding a pipeline.
- `pipelines/formats.json` is the one description of every data file. Change it together with the TypeScript type of the same name; every run and CI check both.
- Before writing a function, search `src/lib` for one that does it, and extend that if it nearly fits. Before finishing, check your diff for copies.
- Code is the source of truth. Add a `.md` file only if code or a comment cannot say it.
- Each fact about the course data has one shared file. `tests/policy/shared-data-rules.test.ts` lists them and fails on a second copy.
- `src/data/api` on `main` is the only copy of the course data, and a deploy is what publishes it. Never write to production D1, change Cloudflare settings or use the maintainer's Cloudflare login; ask before deploying or passing `--force`.
- Verify changes with `pnpm lint`, `pnpm test`, and `pnpm format:check`; policy rules live in `tests/policy/` and `.oxlintrc.json`.
- Current, past and upcoming semesters, and what each page does with them: [docs/semesters.md](docs/semesters.md).
- Index Marketplace operations: [docs/deployment.md](docs/deployment.md#index-marketplace).
- Never type a count, module list or exam date into an article: use the `{{ }}` placeholders in `src/lib/server/article-data.ts`. `tests/policy/articles.test.ts` checks it.
- Cloudflare dashboard settings that are not in the repo: [docs/deployment.md](docs/deployment.md).
- Browser, edge, Worker and deploy caching rules and traps: [docs/caching.md](docs/caching.md).
