# Decisions

**Hospitals call out; the hub never calls in.** No inbound firewall rule, and a
hospital can disconnect by stopping one container. TriNetX and Samply Beam work
the same way.

**Our own small question format, not CQL.** A hospital can read everything it
could be asked to run. Codes are standard SNOMED CT. The cost is that we own the format.

**OMOP tables for the canonical store.** Many research hospitals already have
OMOP, and its vocabularies cover code mapping. OMOP's specimen table has no
aliquot lineage or availability, so `specimen_inventory` adds both. Distant
metastasis is stored as a `measurement`, OMOP's place for cancer modifiers. Each
mapping works out its date.

**Vocabulary is a small stand-in.** Concept ids are local (2 billion and up).
Loading an Athena export replaces `vocabulary.sql`. Questions carry codes, not ids.

**Mapping is SQL.** Hospital data teams can read and review it.

**TypeScript everywhere, checked at runtime.** Hub and site are deployed at
different times by different people, so shared types alone prove nothing. Both
ends parse every message and reject unknown keys.

**"Cannot answer" is not zero.** A site that doesn't record something, or doesn't
know a code, says so. Only real counts enter the total.

**Failures carry no detail.** Database errors can quote patient values. The
detail stays in the site's log.

**"Before and after metastasis"** means the same patient has a specimen on each
side of their first recorded distant metastasis. Same-day collections count as neither.

**The mailbox is a database table.** Expected load is about one question a second
at most. A message broker would be one more thing to run in every deployment.

**Storage is an interface that decides nothing.** The rules live in `hub.ts` and the
time is passed in, so Postgres, D1 and memory behave the same and one test suite
covers all three.

**D1 on Cloudflare, not R2.** A question must be claimed by one hub and answered
once. In SQL that is one indexed statement. R2 could do it with conditional writes, but
finding a site's open tasks would take a billed listing each time. R2 suits large files,
such as site data.

**A waiting site is rung, not polled for.** Long polling as in Samply Beam: the hub
holds a site's request for up to 25 seconds, and a question rings that site's
`Doorbell`. The ring is only a hint. The task is in the store, and the hub rechecks
every 5 seconds, so a lost ring costs seconds, never a question. On Cloudflare the bell
is a Durable Object per site, because the question and the site reach different copies
of the Worker. Several Node hubs would rely on the recheck until someone adds a shared bell.

**"Try again" is not "failed".** Beam's tempfailed and permfailed. A site says
`try-again` for a problem that can pass, such as running out of memory, and the hub offers the
task again after 5 seconds. Every task expires, so retries need no other limit. One
that runs out of time counts as failed; a site that never replied shows as no-reply.

**Dependencies are arguments, not a framework.** `main.ts` and the Worker are the only
places that pick real implementations.

**Cloudflare is one deployment, not a dependency.** Only `deploy/cloudflare` knows
about it. D1 is only reachable from a Worker, so there the hub runs in the Worker
instead of its Docker image, from the same code. The Worker lets signed-in people
reach the page and `/api/`, lets sites reach only the hub's `/site/` routes, and gives
sites no internet access. In compose, Docker networks do the same job.

**Cloudflare site images carry their data.** Containers there have no volumes and
lose their disk on restart, so the synthetic store is built into the image. Real
hospitals mount theirs.

**The model never writes a figure.** It writes a reference such as `[[1.academic.patients]]`,
and our code puts in the hospital's number and its citation. A draft with a typed-out number
is sent back, and is not shown if it stays. The check can't catch numbers spelled out as words.

**The model picks codes from a list.** A wrong SNOMED code that exists would quietly count the
wrong patients. The page also prints each query in words written by our code, so a misreading shows.

**A plain Claude API loop, not an agent framework.** There is one tool and no files or shell, so
it fits in the Worker. The model sees only what the hospitals released.

**Claude Opus 5.5, not 5.6.** The governance principles promise zero data retention at model
providers. Opus 5.6 requires 30 days by default. Zero retention still has to be agreed with
Anthropic before real data goes in.

**The server keeps no conversations.** The page sends the conversation back each time,
but the figures in it are read from the hub again.

**Step timings only from synthetic sites.** The console shows how long each step took at each
site. Those timings follow the size of the groups inside, including ones the release gate hides,
so a site sends them only if its own settings say its data is synthetic. The hub can't turn this
on, and the site logs each trace before sending it. The trace has step names, SQL and times, never
rows or counts.

**Traced sites run the query one step at a time.** DuckDB merges the steps of a single statement,
so they can't be timed apart. A traced site puts each step in a temporary table instead. Same SQL
and same answer (tested), a little slower. Other sites run the single statement.

**Connected means it called recently.** Sites are never called, so the hub can only say how long
one has been silent. Longer than a held request plus 10 seconds counts as disconnected.
