# Add a migration

The store is one SQLite file, `data/vitrine.db`. `MIGRATIONS` in `src/core/db.ts` is a list; an entry's position is the schema number (`SCHEMA_VERSION` is the list's length), so every store out there remembers how many of today's entries it has run.

1. **Append one entry** at the end of `MIGRATIONS`, with a comment naming the feature's file and doc. Never edit, reorder or remove an older one: stores that ran it will not run it again (`tests/shipped-migrations.test.ts` fails with its number). Prefer SQL (`CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`); a function is for data SQL cannot work out, or for adding a column only where it is missing (`addDraftPicks`).
2. **Keep the previous build working.** The new server migrates while the old daemon still has the store open, and a rollback puts an older server on the newer store. So a new column is nullable or has a default, and nothing rebuilds, renames or drops `hosted_sessions` or anything else the daemon reads.
3. **Mirror it** in `src/core/schema.ts`. `tests/model.test.ts` compares a fresh database with it, column by column.
4. **A column that holds a session's id** (`*session_id`, `*hosted_id`) needs two more answers:
   - what removing the session for good does to it: `SESSION_COLUMNS` in `src/core/removal.ts` (`tests/removal.test.ts`);
   - whether it goes along when the session moves to another computer: `MOVE_COLUMNS` in `src/core/move/records.ts` (`tests/move-records.test.ts`).
5. **No secret in a column.** Backups and the Data page show the whole store (`tests/data.test.ts`). Secrets live in the vault or in a 0600 file.
6. **Add the upgrade case** at the end of `tests/model.test.ts`, on the pattern of the last one there: find the step by its text, pin its number (`expect(STEP).toBe(<position>)`), check that it touches only its own tables, open a store from before it, and run it twice.
7. **What needs nothing:** backup and restore copy the whole database, and a restored older archive is migrated as it is opened. The seeded store of the browser specs goes through the same `open()`.
8. **What needs something only sometimes:**
   - a new *file or folder* in the data folder: `src/core/backup.ts`, and the table under "Data folder" in [architecture.md](../architecture.md#data-folder);
   - rows a page shows: some in `tests/e2e/seed.ts`, their names in `tests/e2e/fixture.ts`;
   - something of the person's that should be the same on every linked computer: a kind in `src/core/shared-rows.ts` ([computers.md](../computers.md#the-same-on-every-computer));
   - a column that an early code step already writes: `LATER_COLUMNS` in `db.ts`, whose comment says when.
9. **Write it down:** the feature's page in `docs/`, and "Stored and derived" in [data-and-sync.md](../data-and-sync.md#stored-and-derived).

Run, one per command:

```sh
scripts/pinned-bun test tests/model.test.ts
scripts/pinned-bun test tests/shipped-migrations.test.ts
scripts/pinned-bun test tests/removal.test.ts        # with a session's id in it
scripts/pinned-bun test tests/move-records.test.ts   # the same
```

## Two branches that each added one

Both entries have the same position, and a store that ran one of them would skip the other. Git usually stops at a conflict there; the answer is never to pick a side.

1. The branch merged second puts its entry after the one already on `main`.
2. It changes the number in its upgrade case (`STEP`, "schema 62") and wherever its docs name the migration.
3. A store that ran the branch before the merge has the wrong number: delete it and seed a new one. Never open a real store with an unmerged branch.

## At a release

`tests/fixtures/shipped-migrations.txt` pins each migration that has shipped by a sum of its text. An entry past the last line is free to change, which is what lets a branch renumber its own. Once an install may have run a new one, with a version or with a deploy between versions, pin it:

```sh
scripts/pinned-bun tests/shipped-migrations.ts --write
```

It adds the lines that are missing and writes nothing when an older entry differs. Of a code step the sum covers the step and not the functions it calls (`addLaterColumns`, `backfillWork`): those serve several steps and some grow on purpose.

Example: "Ask a session without waking it; rewind to an earlier prompt": the table `session_asks` in `db.ts` and `schema.ts`, its rule in `removal.ts`, its case in `tests/model.test.ts`.
