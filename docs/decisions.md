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

**D1 on Cloudflare, not R2.** Each waiting site checks its mailbox about three times
a second, and a question must be claimed by one hub and answered once. In SQL that is one
indexed statement. R2 could do it with conditional writes, but every check would be a
billed listing. R2 suits large files, such as site data.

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
