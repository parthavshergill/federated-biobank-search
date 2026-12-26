# Federated biobank search

Ask one question across hospital biobanks and see how many matching patients and
specimens each one holds. Hospitals collect questions and send back counts.
Patient rows never leave them. All data here is synthetic.

## Layout

| Path | What it is |
| --- | --- |
| `packages/contracts` | The question, answer, manifest and signed task. All that hub and site share |
| `apps/hub` | Takes questions, holds one mailbox per site, adds up answers. State in Postgres |
| `apps/site` | Runs in each hospital: collects questions, runs them on a local DuckDB file, applies the release gate |
| `sites/<id>` | A site pack: settings, the SQL mapping from native data to the canonical store, and fake native data |
| `tools/dev` | Local keys, fake data and a command-line question. Not in any image |
| `deploy` | Two Dockerfiles and the local compose file |

## Run it

Needs Node 22.18+, pnpm and Docker.

```sh
pnpm install
pnpm dev:up     # keys, fake data, build, start
pnpm ask        # plasma from breast cancer patients, before and after metastasis
pnpm dev:down   # stop and delete local state
```

Tests: `pnpm typecheck` and `pnpm test`. The hub tests need an empty Postgres
database in `TEST_DATABASE_URL` and are skipped without it.

## Add a hospital

1. Create `sites/<id>/site.json` and `sites/<id>/mapping.sql`.
2. Run the site image with `build`. It refuses to replace the store if a mapping check fails.
3. Add `<id>:<token>` to the hub's `SITES` setting and start the site image with that token.

No hub or site code changes. `tools/dev/test/boundaries.test.ts` fails if platform
code ever names a hospital.

## Not built yet

- Researcher sign-in. Do not expose the hub publicly without something in front of it.
- Privacy rules beyond a minimum count. Repeated, slightly different questions can still reveal a small group.
- The search screen and plain-English questions.
- Matching the same patient across hospitals. Totals say "up to" for that reason.

Why things are the way they are: [docs/decisions.md](docs/decisions.md).
