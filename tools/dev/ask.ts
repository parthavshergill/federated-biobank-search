import type { QueryRequest, QueryResult, RecordedEvent } from "@fbs/contracts";

// Placeholder for the search screen: asks the case study's example question.
const hub = process.env.HUB_URL ?? "http://localhost:8080";
const plasma = { system: "SNOMED", code: "119361006" } as const;
const metastasis = { type: "measurement", codes: [{ system: "SNOMED", code: "399409002" }] } satisfies RecordedEvent; // distant
const request: QueryRequest = {
  requester: "dev@localhost",
  purpose: "local check",
  query: {
    version: 5,
    intendedUse: ["academic-research"],
    has: [{ type: "diagnosis", codes: [{ system: "SNOMED", code: "254837009" }] }], // breast cancer
    specimenGroups: [
      { types: [plasma], timing: { when: "before", event: metastasis } },
      { types: [plasma], timing: { when: "after", event: metastasis } },
    ],
  },
};

const post = await fetch(`${hub}/api/queries`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(request),
});
if (!post.ok) throw new Error(`${post.status}: ${await post.text()}`);
const { id } = (await post.json()) as { id: string };

let result: QueryResult;
do {
  await new Promise((r) => setTimeout(r, 200));
  result = (await (await fetch(`${hub}/api/queries/${id}`)).json()) as QueryResult;
} while (!result.complete);
console.log(JSON.stringify(result, null, 2));
