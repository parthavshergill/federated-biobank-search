/** Stand-in for the search screen. Asks the one example question. */
export const page = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Federated biobank search</title>
<style>
  body { font: 16px/1.5 system-ui, sans-serif; max-width: 46rem; margin: 3rem auto; padding: 0 1rem; color: #1c2733; }
  button { font: inherit; padding: .5rem 1rem; cursor: pointer; }
  table { width: 100%; border-collapse: collapse; margin-top: 1.5rem; }
  th, td { text-align: right; padding: .5rem; border-bottom: 1px solid #d8dee4; }
  th:first-child, td:first-child { text-align: left; }
  tfoot td { font-weight: 600; }
  .note { color: #57636f; }
</style>
<h1>Federated biobank search</h1>
<p>Which breast cancer patients have plasma from both before and after their first distant metastasis?</p>
<button>Ask every hospital</button>
<table hidden>
  <thead><tr><th>Hospital<th>Patients<th>Specimens<th>Available now</thead>
  <tbody></tbody>
  <tfoot></tfoot>
</table>
<p class="note" role="status"></p>
<p class="note">All data is synthetic. This page is a placeholder for the search screen.</p>
<script type="module">
  const $ = (s) => document.querySelector(s);
  const plasma = { system: "SNOMED", code: "119361006" };
  const request = {
    requester: "placeholder page", purpose: "demo",
    query: {
      version: 1,
      diagnoses: [{ system: "SNOMED", code: "254837009" }],
      indexEvent: "distant-metastasis",
      specimenGroups: [{ types: [plasma], timing: "before-index-event" }, { types: [plasma], timing: "after-index-event" }],
    },
  };
  const words = {
    waiting: "Waiting for an answer", retrying: "Trying again", "no-reply": "No reply", "too-few": "Too few to show",
    "cannot-answer": "Cannot answer", declined: "Declined", failed: "Failed",
  };
  const row = (cells) => {
    const tr = document.createElement("tr");
    for (const cell of cells) tr.insertCell().textContent = typeof cell === "number" ? cell.toLocaleString("en-US") : cell;
    return tr;
  };
  const call = async (path, init) => {
    const res = await fetch(path, init);
    if (!res.ok) throw new Error("The hub answered " + res.status + ".");
    return res.json();
  };
  const show = ({ sites, total, complete }) => {
    $("table").hidden = sites.length === 0;
    $("tbody").replaceChildren(...sites.map((s) => row(s.status === "answered"
      ? [s.name, s.patients, s.specimens, s.availableSpecimens ?? "Too few to show"]
      : [s.name, words[s.status], "", ""])));
    $("tfoot").replaceChildren(row(["Total from " + total.sitesCounted + " of " + total.sitesAsked, "up to " + total.patientsUpTo.toLocaleString("en-US"), total.specimens, ""]));
    $("[role=status]").textContent = complete ? "" : "Waiting for hospitals. A sleeping one takes a few seconds to wake.";
  };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  $("button").onclick = async () => {
    $("button").disabled = true;
    try {
      // Hospitals connect on their own; give them a moment after a cold start.
      for (let i = 0; i < 20 && (await call("/api/sites")).length === 0; i++) {
        $("[role=status]").textContent = "Waiting for hospitals to connect.";
        await wait(1000);
      }
      const { id } = await call("/api/queries", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(request) });
      let result;
      do { await wait(300); show(result = await call("/api/queries/" + id)); } while (!result.complete);
      if (result.sites.length === 0) $("[role=status]").textContent = "No hospital is connected yet.";
    } catch (error) {
      $("[role=status]").textContent = error.message;
    } finally {
      $("button").disabled = false;
    }
  };
</script>
</html>
`;
