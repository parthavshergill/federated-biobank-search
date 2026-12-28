# The next 30 days, and how we'd know it's working

In 30 days we would run the platform on a real hospital's test extract, take one specimen request from
search to hospital approval, and add a second hospital without changing platform code.

## The plan

| Days | What we build | Done when |
| --- | --- | --- |
| 1 to 10 | **One hospital's data.** Its data team gives us a test extract and reviews our mapping. The site worker runs all the time on a persistent disk and refreshes every night, which also applies withdrawn consent. Researchers sign in, and each gets a privacy budget. | The hospital's own analyst gets the same counts |
| 11 to 20 | **From a count to an approved request.** The hospital sees a saved request, checks its stock, and approves or declines. | One request has gone all the way through |
| 21 to 30 | **A second hospital, and real buyers.** We add the second hospital with a site folder and nothing else. Five scientists use the platform to scope a study they actually plan. | Both hospitals answer the same question |

We start with a test extract because a live connection needs legal and security review, which we don't control.

Two things come later:

- **Reading pathology and clinical notes**, because buyers need to be able to request specimens first.
- **Matching patients across hospitals.** We would do it only for the patients in an order, by having a neutral third party
  compare coded tokens that each hospital makes before de-identification.

## How we'd know it's working

These targets are starting points.

| Question | Measure | Target |
| --- | --- | --- |
| Are the counts right? | 10 questions, compared with the hospital analyst's own counts | All within the noise we add |
| Does it understand scientists? | 50 questions written by experts, who then judge the query it built | 45 judged right |
| Can buyers act on it? | Specimens in 20 trial requests that the hospital finds in its freezer records | 9 in 10 |
| Is a new hospital cheap to add? | Work to add the second one | 5 working days, no platform code changed |
| Does it stay private? | Our own attack on hidden counts, repeated with budgets on | No better than guessing |
| Can a hospital check us? | Answers the hub received, matched to the hospital's own audit log | Every one |
| Would someone pay? | The five scientists' studies | 3 submit a request they would fund |

We would stop and rethink if a hospital's data team can't maintain its own mapping, or if buyers won't
commit without browsing individual specimens.

## Why the design holds at 100 to 150 health systems

**The first market is about 100 to 150 systems.** That is our estimate, from two groups that overlap heavily:
[102 teaching hospitals integrated with a medical school](https://www.aamc.org/media/10266/download) and
[66 cancer centers designated by the National Cancer Institute that treat patients](https://www.cancer.gov/research/infrastructure/cancer-centers).
We add some large regional systems, which often hold specimens too.

**DuckDB has room to spare at one site.** A 2012 survey of
[US biobanks](https://pmc.ncbi.nlm.nih.gov/articles/PMC3706795/) found a median of 8,000 specimens and a mean of
about 461,000. We timed our academic site, then the same data copied three times, on 4 processor cores:

| Specimens in the store | Before and after metastasis | Every specimen, by collection year |
| --- | --- | --- |
| 4.8 million | 0.4 s | 1.7 s |
| 14 million | 0.6 s | 4.6 s |

A site gets 30 seconds to answer, so a much larger biobank, or one on a slower machine, needs a tighter limit on broad questions.

**A database is enough as the mailbox.** We expect about one question a second at the busiest. We ran the hub's code on Postgres with
150 simulated hospitals, each taking 0.12 seconds per question, on one 4-core machine:

| Questions a second | Typical wait | 95 in 100 finish within | Answers lost |
| --- | --- | --- | --- |
| 1 | 0.3 s | 0.3 s | 0 |
| 6 | 0.3 s | 0.3 s | 0 |
| 10 | 1.5 s | 2.7 s | 0 |

At 10 a second the hospitals are the limit, not the mailbox. Each works on one question at a time, so it finishes about 8 a second.
The test leaves out network delay and connection handling.

**The demo's database, D1, would have to go first.** A question to 150 hospitals takes about 600 small database
operations, and D1 [runs them one at a time](https://developers.cloudflare.com/d1/platform/limits/). At 1 ms each, that is one or
two questions a second. This is an estimate, not a test. Postgres already works behind the same `DataStore` interface.

## What breaks next

- **Facts that live in notes.** Stage, tumor content and response to treatment often exist only in free text. A language model
  would have to read the notes inside the hospital (principle 06), and each field it fills in needs a measured error rate.
- **Real consent forms.** Every question now states its intended use, and a specimen counts only if its consent allows that use
  (principle 05). Real forms are vaguer than our categories, so each hospital will need to decide what its older forms allow.
- **One person at two health systems.** We assume each system's pipeline removes its own duplicate patients. Someone treated at two
  systems still counts once at each, so patient totals say "up to". Specimen totals are unaffected, because each tube is in one place.
- **Stock that has moved.** Availability is as fresh as the last data load, so the hospital confirms it before approving a request.

## What federation costs

- Every question uses up some of a hospital's privacy budget.
- A hospital that is offline is missing from the answer.
- Nobody can browse individual specimens.
- The slowest hospital sets the wait.

A central index, or a mix of both, stays possible, because each site already builds a clean, de-identified file.
The hard part would be new agreements with every hospital, not the software.
