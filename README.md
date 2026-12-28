# Federated biobank search

Ask one question across hospital biobanks and see how many matching patients and
specimens each one holds. Hospitals collect questions and send back approximate counts.
Patient rows never leave them. All data here is synthetic.

Live demo: https://federated-biobank-search.parthavshergill.workers.dev. The dev console is at `/console` and the catalog at `/catalog`.

## Layout

| Path | What it is |
| --- | --- |
| `packages/contracts` | The question, answer, manifest and signed task. All that hub and site share |
| `apps/hub` | Takes questions, holds one mailbox per site, adds up answers, and serves the dev console. State behind a `DataStore` |
| `apps/site` | Runs in each hospital. `build` is the data pipeline: map, keep permitted specimens, de-identify, check. `serve` answers questions from the result, through the release gate |
| `apps/search` | The search page: a goal in, hospital counts and a specimen request out. Also the catalog at `/catalog`, for browsing biobanks. A client of the hub like any other. The pages are React, in `web/` |
| `sites/<id>` | A site pack: settings, the SQL mapping from native data to the canonical store, and fake native data |
| `tools/dev` | Local keys, fake data and a command-line question. Not in any image |
| `deploy` | Two Dockerfiles and the local compose file |
| `deploy/cloudflare` | The hub as a Worker on D1, the hospitals as Cloudflare Containers |

## Run it

Needs Node 22.18+, pnpm and Docker.

```sh
pnpm install
pnpm dev:up     # keys, fake data, build, start
                # then open http://localhost:8080/console, or:
pnpm ask        # plasma from breast cancer patients, before and after metastasis
ANTHROPIC_API_KEY=... pnpm dev:search   # plain-language search on http://localhost:8081
pnpm dev:down   # stop and delete local state
```

Tests: `pnpm typecheck` and `pnpm test`. The Postgres store tests need an empty
database in `TEST_DATABASE_URL` and are skipped without it. CI runs everything.

## The three hospitals

| Site | Name | Patients | Specimens in the native data | Native data | Doesn't record |
| --- | --- | --- | --- | --- | --- |
| `academic` | Carrowick University Health, a large academic system | 150,000 | 5.0M | OMOP-like warehouse and a lab system export, Parquet | Hours to processing, RNA integrity, subtypes of some cancers, some old volumes |
| `regional` | Larkmere Regional Health, a medium regional network | 164,000 | 660,000 | FHIR NDJSON and an inventory CSV | Healthy donors, body site, volume, handling, tumor details, analyses done, some lab tests |
| `cancer-center` | Ashvane Cancer Center, a medium cancer center | 40,000 | 286,000 | Tumor registry CSV and a freezer inventory | Any diagnosis or treatment outside cancer, cell counts, normal ranges |

The names are made up. Between them they cover about 800 diagnoses and symptoms, often several in one patient, and healthy donors. `tools/dev/patients.sql` makes the people,
`sites/<id>/synth.json` says how many and with what, and `sites/<id>/synth.sql` writes them out the
way that hospital's systems would.

## What a question can ask

`packages/contracts/src/query.ts` defines it. Every question says what the specimens are for. Patients: sex, and any diagnosis, treatment, procedure,
measurement or observation they have or lack, down to one mutation, a class of drugs or a score. Specimens: type, body site, before or after any such event,
age at collection, volume per tube or in total per patient, separate draws, one visit, handling, tumor content, analyses already done, and how many tubes each patient has to give.
Only patients with all of that in stock count. A question can also ask for one breakdown of the patient count: by specimen type, collection year, age or sex. To add a disease, drug, test or
specimen type, add a line to `packages/contracts/src/vocabulary.json`, which hospitals and search both read. No code changes.
Where its codes and names come from, and the licences to check before real use, is in [VOCABULARY.md](packages/contracts/VOCABULARY.md).
To build a hospital with a full OMOP vocabulary instead, put the files Athena exports in a directory and set `VOCABULARY_DIR` to it.

`GET /api/add-ons` lists what can be ordered at extra cost, such as sequencing or follow-up records: each hospital's
`addOns` from its `site.json`, and the platform's own from `apps/hub/src/add-ons.ts`. A hospital's `terms` (price, shipping
time and permitted uses by specimen type) are in its entry at `GET /api/sites`. All prices are made up. The search page can save a specimen request, but no hospital receives it yet.

## The catalog

`/catalog` lists the biobanks with filters and sorting, and `/catalog/<id>` is one biobank's storefront. Neither asks a hospital
anything: they show what hospitals published in advance, so they work while hospitals sleep. A request starts from a row and opens the search page with that query.

- **Stock.** A hospital with a `stock` block in its `site.json` publishes a summary once it is idle: patients and specimens in stock, for each group of patients, use and
  specimen type it lists. `GET /api/stock` returns them. A search gives the same number of patients. The number of specimens is all that is left, not only what one request needs.
- **Service.** Order handling figures from the `service` block: review and agreement time, approvals, cold chain, accreditation. The page marks them with *
  while `sample` is true. All of them are made up here.

## What a hospital protects, and how

- **Consent.** The mapping lists what each specimen may be used for: academic, commercial or genetic research, and training AI.
  `build` withholds a specimen with no permitted use and logs how many there were. Every question names its `intendedUse`, and
  only specimens that allow all of it count. If a hospital's published `terms` never offer a specimen type for that use, it declines. Run `build` again
  to pick up withdrawals. A running site moves to the new store at its next question.
- **De-identification.** The store has random patient and specimen ids, and each patient's dates are moved back by the
  same 1 to 365 days. The key back to the hospital's own ids goes to `LINK_PATH`, which `serve` never reads.
- **Noise.** Every count gets differentially private noise, then is rounded to 10. Settings are under `release` in `site.json`.
- **Audit.** Each site logs every question, reply, refusal, published stock summary and data load.

The noise has limits. Read "Counts are differentially private" in [docs/decisions.md](docs/decisions.md) before using real data.

## Deploy to Cloudflare

Needs a Workers Paid account and Docker. The token needs edit rights for Workers
Scripts, Containers, D1 and R2.

```sh
export CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=...
pnpm deploy:cloudflare              # add --dry-run to build without deploying
```

This creates the D1 database and the R2 bucket for hospital audit logs if they are missing, applies `deploy/cloudflare/migrations`,
builds the hospital images and deploys. Each deploy makes new signing keys and site
tokens, and restarts the containers. Containers sleep when idle, so the first
question after a quiet spell takes longer.

Search is the home page. Its questions need a Worker secret named `ANTHROPIC_API_KEY`. Set it once, in the
dashboard or with `wrangler secret put`. Deploys keep it, and without it the page
runs only queries people write themselves. A visitor gets 5 searches a minute and everyone together 300 a day
(`apps/search/src/limiter.ts`). Also set a spend limit on the key itself.

The site is open to anyone with the link, because all data is synthetic. Before any
real data goes in, turn on Cloudflare Access for the Worker and set `REQUIRE_LOGIN`
to `true` in `wrangler.jsonc`. Requests without a login then get a 403.

The dev console at `/console` shows each step of a question inside each site. A site sends those
timings only while its own `site.json` says `"synthetic": true`. Leave that out for real
data, and also put `/api/queries/:id/timeline` behind an operator login, since exact answer
times hint at how large a hidden group is.

## Swap a provider

The hub and the site agent get everything they depend on from their caller:
storage, clock, HTTP, audit log and the thing that answers questions.

| Interface | Implementations |
| --- | --- |
| `DataStore` (`apps/hub/src/store.ts`) | memory, Postgres, D1 |
| `HubClient`, `Answerer` (`apps/site/src`) | HTTP, DuckDB |
| `AuditLog` (`apps/site/src/audit.ts`) | file, HTTP (R2 on Cloudflare) |
| `Noise`, `Ledger` (`apps/site/src/privacy.ts`) | keyed by a site secret, file |
| `Doorbell` (`apps/hub/src/doorbell.ts`) | one process, Durable Object |
| `Model`, `HubClient`, `Limiter` (`apps/search/src`) | Claude, HTTP, memory and Durable Object |
| `Literature` (`apps/search/src/literature.ts`) | PubMed, with Europe PMC as its fallback |
| `RequestStore` (`apps/search/src/requests.ts`) | memory, D1 |
| `Clock` (`packages/contracts`) | system |

A new `DataStore` has to pass `apps/hub/test/store-contract.ts`, which runs against
all three. `tools/dev/test/integration.test.ts` runs the real hub, agents and every site
pack together in one process with no network or database.

## Add a hospital

1. Create `sites/<id>/site.json` and `sites/<id>/mapping.sql`. Set `recordsOnly` from what the hospital collects, not from
   its rows, `collectsOnly` and `recordsValues` from what its specimen system can record, and never cut the vocabulary down to codes its patients have: that would reveal who has what.
   List codes finer than the hospital's own in `doesNotRecord`, such as the stages of a disease it codes only as a whole. Otherwise a question about one gets
   "too few" where the true answer is "indeterminate". Check this again whenever `vocabulary.json` gains narrower codes.
2. Run the site image with `build`. It refuses to replace the store if a mapping check fails.
3. Add `<id>:<token>` to the hub's `SITES` setting and start the site image with that token.

On Cloudflare, also add one image to `deploy/cloudflare/wrangler.jsonc`.

No hub or site code changes. `tools/dev/test/boundaries.test.ts` fails if platform
code ever names a hospital. `tools/dev/test/holdout.test.ts` checks the platform against a hospital outside `sites/` that
nobody tunes for, and lists the gaps we know of. Don't fit anything to its data.

## Not built yet

- Researcher sign-in in the hub itself. The Cloudflare deployment can use Cloudflare Access, off for now. Anywhere else, put a login in front.
- A privacy budget per researcher, which needs a login first. The demo hospitals have no budget at all, so someone who asks hundreds of overlapping questions can still average the noise away.
- Checking that researchers' work matches the `intendedUse` they state, and checking consent again when specimens are released. Both need a login and an approval step.
- Sending a saved request to the hospital, and its approval.
- Anything a hospital could say about a question beyond counts and one breakdown.
- Matching the same patient across hospitals. Totals say "up to" for that reason.

Why things are the way they are: [docs/decisions.md](docs/decisions.md).
What we would build next, and how we would measure it: [docs/next-30-days.md](docs/next-30-days.md).
