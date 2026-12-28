# Decisions

**Hospitals call out; the hub never calls in.** No inbound firewall rule, and a
hospital can disconnect by stopping one container. TriNetX and Samply Beam work
the same way.

**Our own small question format, not CQL.** A hospital can read everything it
could be asked to run. Codes are standard SNOMED CT. The cost is that we own the format.

**OMOP tables for the canonical store.** Many research hospitals already have
OMOP, and its vocabularies cover code mapping. OMOP's specimen table has no
aliquot lineage, availability or handling, so `specimen_inventory` adds them, and
`specimen_analysis` lists analyses already done on a specimen.

**One kind of building block for everything that happened to a patient.** A question is made of
recorded events: a type (one OMOP table each), standard codes, and for measurements a range or a
result. The same block says what a patient has, has one of, lacks, or what "before" and "after" refer to. So a new
disease, drug or test is a row in the vocabulary, never a change to the format. Distant metastasis is
one such event, a `measurement`, which is OMOP's place for cancer modifiers.

**Conditions combine in three lists, not a free tree.** A patient has all of `has`, one of each list in `hasAnyOf`, and none of `lacks`.
Any mix of "and" and "or" can be written that way. A tree of any depth would be no more able, and harder for a hospital to
review, for a language model to get right, and for us to recognize when two questions are the same.

**Every timing names its own event.** `timing` goes on a specimen group or on an event, and says before, after or around which other event, and
whether that is the first, the last or any of them. There used to be one `indexEvent` for the whole question, which couldn't say "after surgery and before relapse"
or "HbA1c within 30 days of the sample". Repeating the event is wordier, but every condition can be read, changed or taken away on its own.
A timing can't be placed around another timing.

**One list of specimen properties.** `SPECIMEN_FIELDS` says, for each, its allowed values, how they compare and what a hospital must
record. The question format, the check for "indeterminate", the SQL, the check of a mapping's values and the text the language model reads follow from it. So a new property is an entry there, a column in
the store with its mapping, and the column's name in the runner.

**Values of a property are our own short names.** Tube type, preservation and tissue status come from lists in code, and each mapping translates the hospital's own labels.
Serum from a serum-separator tube is the same serum whether or not a question also says EDTA, or frozen. So `recordsValues` in `site.json` says which values the hospital's system
can record for each specimen type, and whether it always does. A question that differs only in what that rules out gets the same noise. Otherwise each such
wording would be another free look at one count. Take the list from the system, such as the choices in its form, never from the rows: a list that grew with
them would show when the first such specimen came in. The build fails if a row breaks it. `collectsOnly` does the same for specimen types and body sites,
so at a hospital that keeps no saliva, plasma or saliva is just plasma.

**A stage is a code, like any other finding.** SNOMED has one per clinical stage and per stage of kidney disease, so staging needs no field of its own. A cancer's stage
is the one at diagnosis: it stays the same when the cancer spreads later, which is on record as distant metastasis.

**Line of therapy is an observation, not a field.** SNOMED has codes for first, second and third line treatment, for response,
progression and death. The store dates them like any other event, so "pembrolizumab as second line" is that drug around second
line treatment. No query field was needed. Hospitals without a treatment log answer "indeterminate".

**A response belongs to a treatment.** "Progressed on osimertinib" is one fact, and progression at some time plus osimertinib at some time is another. So an
observation can name the treatment it is about (`onTreatment`), and the store has one row for each drug of that line. A hospital that logs responses without the drug answers "indeterminate".

**A mutation and a drug class are codes too.** A mutation is its ClinVar number, under the gene's LOINC code, so a hospital that knows only the gene gives an upper limit. A class such as
GLP-1 receptor agonist is its MED-RT code, over the RxNorm codes of the drugs. Members come from RxClass, plus the class on the FDA label where RxClass has none for an ingredient.
Both lists are in the public domain. Scores and grades are LOINC numbers and SNOMED codes, like other results.

**Normal is what the laboratory said.** `above-normal` compares a number with the range that came with that result, because ranges differ by laboratory, age and sex. The platform
holds no ranges of its own. A result without a range is neither above nor below.

**Same day means a collection day.** `sameDay` finds tissue and blood from one visit. The store has dates and no visits, so two visits on one day count as one.

**A healthy donor is recorded, not inferred.** Having no diagnosis on file doesn't show that someone is
healthy, so it is an `observation` the hospital made when it enrolled them.

**What can be ordered is not what is on record.** "Already sequenced" is a fact about a specimen and part of a
question. "Can be sequenced for a price" is an add-on: a price list entry that a hospital publishes in its
`site.json`, or the platform in `apps/hub/src/add-ons.ts`. It holds no patient data, so it skips the release gate. So do a hospital's
`terms`: price, shipping time and permitted uses by specimen type.

**Hospitals store one unit per test.** Mappings convert, and a question in another unit is
"indeterminate". Comparing numbers across units would give a count that looks fine and is wrong.

**Age at collection, not birth dates.** The pipeline works out each donor's age and drops the birth date.
Ages of 90 and over are one group. Questions use steps of 5 years, plus 18, because free choice of age
would allow many near-identical questions, which average the noise away. Volumes, handling limits
and days come from short lists for the same reason, and lab values go to two significant digits. That removes the
cheap way to ask one thing many times. Many different overlapping questions are still possible: neighboring limits, or a second specimen group that asks for less than
the first, count the same or nearly the same people with new noise. Only a budget stops those. Body sites are another example: breast cancer patients' tissue is
nearly all from the breast, so breast plus any other site is one more look at them. Which sites go with a diagnosis depends on the patients, so no setting can say it.

**Vocabulary is a small stand-in.** Concept ids are local (2 billion and up).
A hospital with its own copy of the OMOP vocabulary sets `VOCABULARY_DIR` for the build, which then reads the files Athena
exports (`CONCEPT`, `CONCEPT_ANCESTOR` and `CONCEPT_RELATIONSHIP`) in place of our list. They stay out of the repo and the images, because their licences
limit sharing. The build stops if they lack a code that search offers. Units still come from our list, since OMOP doesn't fix them. A diagnosis code
takes the closest "Maps to" there is, and one with none is left out. One data file, `vocabulary.json`, feeds the hospitals, search and the breakdown groups. Questions carry codes, not ids.
*Never cut the vocabulary down to what patients have.* A site says which codes it doesn't know, with no noise, so
a trimmed one would say exactly which diagnoses nobody there has, and so which ones somebody does. Load whole
vocabularies, and use `recordsOnly` or `doesNotRecord` for what a hospital doesn't record. List a code because of how the
hospital codes, never because no patient has it: that would be the same leak. The build fails if a code in `doesNotRecord` has rows. The build fails if a mapping changes the vocabulary, but it can't tell whether the list itself was trimmed.

**Mapping is SQL.** Hospital data teams can read and review it.

**Consent and de-identification happen before the store exists.** The pipeline maps native data in
memory, drops specimens without permission, then writes a store with random ids and shifted dates.
Questions can only reach that store. One shift per patient keeps the time between their events
exact, so "before" and "after" still work. The key back to the hospital's ids is a separate file
that the question-answering process never reads. Keeping it means ids stay the same after a refresh.

**Every question names its intended use, with no default.** Consent isn't yes or no: a patient may allow academic
research but not companies, or research but not training AI. So the store lists each specimen's permitted uses, and
the runner counts only specimens that allow everything the question names. It works per specimen, because consent can
differ by study or form.

- *What nobody asked the patient about isn't permitted.* An old consent form without a question on AI is a no.
- *Uses are rows, not columns or ranked tiers.* Consent forms ask about them separately, and a patient can allow AI but not
  companies. A new use is one more name in `Use`.
- *Hospital policy counts too.* The published `terms` say which uses a hospital offers per specimen type. If they
  rule out every type in a group that they cover, the hospital declines and says why. That comes from public settings, so it reveals nothing.
  Patients' own choices show up only in the noisy counts.
- *The cost is privacy.* Up to eight versions of one question differ only in use, and where most patients allow everything
  they count nearly the same people. Where one agreement covers a use for everybody, `alwaysPermitted` in `site.json` says so,
  the build checks it, and naming that use gets the same noise as leaving it out. Only a budget covers the rest; the demo hospitals have none.
- *It is what the researcher says.* Nothing checks it yet. That needs a login and an approval step.

**Counts are differentially private.** A minimum count alone fails: asking two overlapping questions
and subtracting gave us 21 of 29 hidden counts. Now each count gets two-sided geometric noise, sized so
that one patient's presence hardly changes the odds of any answer, and is then rounded. Hiding small groups
looks only at the noisy count, so a true zero also reads as "too few". At `epsilon` 0.5, 95 in 100 patient counts are within 6 before rounding.

- *Same question, same noise.* The noise is keyed by a site secret, the question and the build of the
  data, so repeating or reordering a question gives nothing new.
- *Equal questions are written one way first* (`plainQuery`), where their form shows that they are equal: two alternatives of one kind are one event with both
  codes, and an event that something is placed around needn't be listed again. A collection year that every specimen meets is dropped too, going by the
  date of the data and `collectingSince` in `site.json`, never by the oldest specimen in the store, which would say something about a patient. A condition goes if a stricter one already covers it, such
  as a gene beside one of its mutations, or within 60 days beside within 30. So does a limit beyond a score's scale, and a specimen type that never has the number asked for. What only the rows could
  show stays: an HbA1c of at least 4.0 and of at least 4.1 may be the same people, and both cost budget.
- *Different questions can still close in on dates.* There are 136 windows and gaps before or after one event, nearly all different counts, and counts for several of them roughly show when things happened in a small group.
  We kept the windows of 1 and 3 days, because sepsis and stroke studies need them. Only a budget limits this.
- *An answer is one count.* Specimens are the patients times the tubes the question needs from each, so they need no noise of
  their own and cost nothing. An answer costs one `epsilon`, down from up to four when it also counted every matching tube.
- *The guarantee holds up to a total.* `budget` caps what one build of the data can give away, over all
  questioners. Without it, noise only slows an attacker: averaging many overlapping questions
  recovered a hidden count 7% of the time with 2 questions, 23% with 20 and 78% with 400. Guessing gets 10%.
- *The demo hospitals have no budget*, because the site is public and any visitor could use it up. Their
  patients are made up. A site without `"synthetic": true` refuses to start without one.
- *Not covered:* a patient seen at two hospitals is protected at each one, not across them. Traces and
  answer times aren't noisy, which is why only synthetic sites send traces. A refresh makes new noise and
  charges the budget again.
- *A small sampler of our own, not a library.* We found no maintained one for TypeScript. In a side-by-side
  sample ours matched OpenDP's distribution, but it uses ordinary floating point and nobody has audited it.
  Replace or audit it before real data.

**A breakdown is one more release, not many.** It counts patients per group, and one patient is in at most
three groups (one for sex). Noise three times as strong on every group then covers the whole breakdown for a
single `epsilon`. So an answer with a breakdown costs one `epsilon` more.

- *Groups are a fixed list in code*, and every one comes back. Which groups exist would otherwise be a fact about patients.
- *A patient in more than three is counted in three picked by hash*, which depends on nobody else. So groups read
  low where patients have many samples, evenly rather than favoring some groups, and they don't add up to the patient count.
- *Small groups need a higher bar*: about 40 patients instead of 20, because stronger noise lifts more small groups past it.
- *The main counts ignore the breakdown.* Their noise and charge are the same with any breakdown or none. Otherwise
  each breakdown would be another noisy look at the same count.
- *Collection years are up to a year early*, because the store's dates are shifted.

**TypeScript everywhere, checked at runtime.** Hub and site are deployed at
different times by different people, so shared types alone prove nothing. Both
ends parse every message and reject unknown keys.

**"Indeterminate" is neither zero nor a count.** A hospital that can't check a condition names it and leaves it
out, or looks for the closest wider code it records, and says how many it has at most.

- *The count has to stay an upper limit.* So a code that patients must have can be widened, but one they must not
  have is left out: excluding more people could lose some who fit. An event that places specimens in time can be
  widened only without the timing, because the first of a wider event may have come earlier.
- *Any of a wider event is safe.* Whoever has a sample near any breast cancer record has one near any cancer record, so that timing stays.
- *Alternatives need every one to be checkable*, at least roughly. If the hospital can't say who has one of them, anybody could.
- *Sometimes there is no useful limit.* A cancer center asked about diabetes could only count everybody, so it gives no number.
- *A breakdown isn't an upper limit, so there is none.* A patient counts in at most three groups, and fitting the
  wider question with more specimens can move them out of one.
- *The limit is about right, not exact.* Like every count it is noisy, rounded and capped per patient, so it can be a little below the true number.
- *A code with two wider ones is replaced by both*, because its patients may be under either.
- *It says nothing about patients.* What is indeterminate comes from the vocabulary and `site.json` alone, as long
  as the vocabulary is whole. `recordsOnly` is for a hospital that has diagnoses but only cancers, and `doesNotRecord` for codes finer than its own.
- *It costs no extra privacy.* The limit is exactly the answer to the wider question, with the same noise, key and charge.
- *Limits stay out of the total*, which adds up only real counts.
- *The site decides, not the hub.* The hub used to answer from the manifest, but only the site can give the limit.

**Failures carry no detail.** Database errors can quote patient values. The
detail stays in the site's log.

**Only what fits the request is available.** A buyer wants to know what they can order. So a hospital counts the patients who
have enough tubes in stock for everything asked, and the specimens are the tubes those patients would give. It doesn't
say how many more it holds.

- *In stock* means something is left, as of the hospital's last data load, so an order still needs a check. A tube that was split counts
  while some of it is left, and each aliquot is a tube of its own.
- *One tube fills one place.* Every specimen group needs tubes of its own, `tubes` from each patient and one unless the question says more. The runner
  checks that all groups can be filled at once with Hall's theorem: for every choice of groups, the tubes that fit any of them must be
  at least as many as those groups need together. With at most four groups, that is 15 comparisons per patient.
- *A draw is a collection day*, because tubes from one visit share it, and a serial study needs a tube from each. So `minDraws` 3 needs three tubes.
- *A total volume is a condition, not an amount to order.* `minTotalVolumeMl` 5 finds patients whose tubes hold 5 mL together. That can take one tube or
  twenty, so the answer has patients and no number of specimens. The question alone decides that.
- *Draws and total volume are checked per group.* Two overlapping groups can both rely on the same tube for their days or their volume.
  Only the number of tubes is checked over all groups. Groups before and after an event never overlap, so there it makes no difference.

**"Before" and "after"** an event refer to the first one on record, unless the question says the last or any. Same-day collections
count as neither. "Around" counts both sides and the day itself, so it needs a number of days.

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

**Audit logs on Cloudflare go to R2.** For the same reason, a file would vanish when a container sleeps.
Each entry is its own object under the hospital's name, written before the reply leaves. The container
reaches only its own hospital's log, through the Worker, and holds no R2 key. Elsewhere it is a file on a volume.

**The model never writes a figure.** It writes a reference such as `[[1.academic.patients]]`,
and our code puts in the hospital's number and its citation. A draft with a typed-out number
is sent back, and is not shown if it stays. The check can't catch numbers spelled out as words.

**The model picks codes from a list.** A wrong SNOMED code that exists would quietly count the
wrong patients. The page also prints each query field by field, with the official name of
every code, so a misreading shows.

**A plain Claude API loop, not an agent framework.** There are three small tools and no files or shell, so
it fits in the Worker. The model sees only what the hospitals released.

**Claude Opus 5.5, for the demo and after.** Principle 06 promises zero data retention at model providers. Anthropic
offers that for Opus 5.5, Sonnet 5.6 and Haiku 5.5, but Opus 5.6 keeps prompts and answers for 30 days unless Anthropic approves the
organization ([terms](https://platform.claude.com/docs/en/manage-claude/api-and-data-retention), read 28 December 2026).
Zero retention has to be agreed with Anthropic first, and it isn't yet, so today's demo falls under their standard 30 days.
That departs from principle 06 and is acceptable only because every patient is synthetic. Before real data: sign the
agreement, and keep to models and features it covers.

**Sonnet 5.6 was tried and not used.** On the same conversations (28 December 2026) it was no faster, because it writes
a little faster but wrote and thought more. Its safety filter also declined three of four study goals, all ordinary
biomedical questions, so an older Sonnet answered those. Opus 5.5 declined one of the four. Sonnet's answers named what wasn't checked
more often than what to order.

**Haiku 5.5 was tried and not used.** On the same day it answered all four study goals itself, for about $0.05 each where Opus
costs about $0.25. It was no faster (26 to 53 seconds), because it thinks several times as much. Its answers were weaker: for resistance to a
lung cancer drug it ordered tumors from any time, also from before the drug, and it left a researcher's budget unused. Most answers
also went back once, usually for typed-out numbers. It can run under zero retention, like Opus 5.5. Above 100,000 tokens a request costs
five times as much, and our instructions are just over that. If cost ever matters more than quality, shorten them first.

**Most of a turn's wait was not the model.** A study goal took about 80 seconds and now takes about 40. Hospital containers
have two CPUs, because the largest one needed up to five seconds per query on a quarter of one. The model gets at most two rounds of
searches. Code settles small faults itself, such as an unusable follow-up, where it used to ask for the whole answer again.
The 100,000 tokens of codes in the instructions are cached for an hour, for all conversations together.

**The server keeps no conversations.** The page sends the conversation back each time,
but the figures in it are read from the hub again.

**Step timings only from synthetic sites.** The console shows how long each step took at each
site. Those timings follow the size of the groups inside, including ones the release gate hides,
so a site sends them only if its own settings say its data is synthetic. The hub can't turn this
on, and the site logs each trace before sending it. The trace has step names, SQL and times, never
rows or counts.

**The console shows copies of audit entries, not the audit log.** The log belongs to the hospital, and the
hub has no way to read it. A synthetic site adds a copy of the entry it just wrote to its trace, and logs that
it did. It is what the hospital says it stored, not proof. It names who asked and why, like the entry. There is no list of recent entries: the site is
public, and it would show other people's questions.

**Traced sites run the query one step at a time.** DuckDB merges the steps of a single statement,
so they can't be timed apart. A traced site puts each step in a temporary table instead. Same SQL
and same answer (tested), a little slower. Other sites run the single statement.

**Connected means it called recently.** Sites are never called, so the hub can only say how long
one has been silent. Longer than a held request plus 10 seconds counts as disconnected.

**Papers are read apart from hospital data.** For a goal or a design question, a second model conversation
searches PubMed. It is given only the researcher's messages, and the main one can't pass it anything: its
tool takes no input. So no count can reach a search term. Each finding needs a quote that code finds word for word
in the abstract, and its link comes from PubMed's record, so a paper can't be made up. PubMed is free
and keeps the terms as short keywords. Claude's own web search cites whole web pages and costs a fee per search.

**The model arranges the page, code draws it.** The model picks from twelve pieces, such as a funnel, a comparison or a
study design, and puts them in order. A piece only names a search or a finding, and code fills in every figure. Code also checks
the arrangement before it is shown. json-render did the same with a library, but its open format needed a stricter
one on top, and it made the page larger. The answer isn't streamed word by word, because every figure in it is checked first.

**A funnel counts one thing and only draws searches that have already run.** Each bar adds a limit to the one before it and asks
each patient for as many specimens, so every step shows specimens remaining. There was also a button that counted any query one
condition at a time. It is gone, because each step was another noisy count from every hospital: slow to wait for, and it used up privacy.

**The AI SDK runs the agent.** It calls the model, runs the tools, repeats, and streams each step to the page, inside the
Worker and straight to Claude's API. Anthropic's hosted sessions keep the conversation until it is deleted, which rules out zero
retention, and so does the message thread that its own tool runner uses by default. Codex speaks only to models with OpenAI's
Responses API. Pi Durable resumes a run after a crash, which a turn of under a minute doesn't need, and it would
store every conversation.

**Thoughts are shown, but not the figures in them.** The page shows the model's summary of its thinking and each tool call as
they happen, then folds them away when the checked answer arrives. A thought is the model's own words, so any sentence
that names a figure the researcher, a query or a paper didn't is left out. The model's raw text and tool inputs never reach the page.

**Trade-offs come from separate queries.** The model asks for the bare design and again with one limit added, all at
once, so the page can show what each limit costs. Edits by the researcher join the same table.

**The page draws the results, the model adds a sentence or two.** Counts, prices, reasons and
the query come from code. The model turns a goal into a query, lists what it assumed,
and closes with a short answer whose figures are references that code fills in. It can misjudge
a count, but it can't invent one.

**Every field and value has a one-word name.** The page once showed `has[0].codes` and `commercial-research` as they
are, which was hard to read. The names now stand in one list beside the query format (`labels.ts`). A new field without one doesn't
compile, and a test finds a value without one, so adding either still needs no change to the page. Medical codes
keep their official name. The model and the query editor still use the format itself.

**A query can run without the model.** Removing a condition, or editing the query, asks the
hospitals directly. It costs no model call, so it doesn't count towards the daily limit.

**A specimen request holds no personal details.** It saves the query, the number of patients per
hospital, the add-ons and an estimate, under a reference that can't be guessed. Hospitals don't
see it yet. Contact details, approval and payment need a login first.

**The catalog shows what hospitals publish, not what they answer.** Browsing means many small questions, and each would cost privacy
budget and need the hospital awake. So a hospital can publish one summary of its stock, with the groups of patients and uses it chooses.
Every number of patients in it is the answer to an ordinary question, with the same noise and the same charge, so it reveals nothing more than asking and
a search gives the same number. It counts all of them at once, because hundreds of separate questions would take minutes. The whole
summary is charged before anything is counted, all or nothing. The demo hospitals' summaries cost an epsilon in the hundreds, which only synthetic data can bear.
With real data a summary must have a budget of its own.

**The catalog counts all specimens in stock, a search only those it would order.** People order tubes, so the catalog shows how many are left. That is a separate
count with its own noise and charge. One patient can have many tubes, so `mostPerPatient` in `site.json` limits how many of one patient's are counted
in each number, and the noise is as strong as that limit. The limit is published, so it comes from the collection protocol, never from the rows. A wide type,
such as tissue, needs a limit that covers its narrower types together. The number shows only beside a
number of patients, and only if it is larger than its noise usually is. Otherwise the page shows the number of patients with a plus. A search still counts the tubes it asks each patient for,
so the page calls one "Stock" and shows patients beside it.

**A summary is worked out once per build.** A new build has new noise and is charged again. *Before real data:* a minimum time between summaries, such as 30 days,
that keeps the old one until then. Otherwise a nightly build would spend the budget in days.

**Changing `epsilon` without a new build reuses the same random draws.** The noise label and the ledger key leave `epsilon` out, for searches as well as summaries.
So the old and new numbers together narrow down the exact count, and the second is not charged. *Before real data:* put `epsilon` in both.

**Order handling figures are typed in, not computed.** Review time, approvals, cold chain and accreditation come from a hospital's own reports, in the
`service` block of `site.json`, and skip the release gate. New patients and follow-up do come from patients, so those are rounded. The page marks every such value with * while they are made up.

**A conversation has one specimen request.** It holds a line for each group of patients, such as cases and controls, and
stays beside the chat until the researcher saves it. The assistant may put in only numbers the researcher named. Code divides
the patients over the hospitals, from the cheapest unless told otherwise, and adds up the cost. A part nobody has priced is
named next to the total instead of hiding it. An add-on charged per specimen is chosen for each kind of specimen, and a budget is turned into patients by code. Each question carries what the card holds, with every change made by hand, so the
assistant talks about the order the researcher sees. Only an answer that sets the request changes it.
