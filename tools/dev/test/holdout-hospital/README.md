# A hospital nobody tunes for

Exists only for `../holdout.test.ts`. It is outside `sites/` on purpose, so it gets no keys, no container and no place on the live site.

Its data differs from the hospitals in `sites/` in as many ways as we could think of. If search works here without a
change to platform code, that code isn't fitted to our own fake data.

- Don't change platform code, vocabulary or another hospital's data to suit this one. When a test here fails, fix the general problem.
- If a schema change breaks `mapping.sql`, change only what the new schema needs.
