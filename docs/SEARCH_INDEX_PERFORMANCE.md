# Faster episode metadata updates

The updated server SQL refreshed 20 episodes in **90 ms**, down from **1,426 ms** on a synthetic 50,000-item library. That is a **15.9× speedup** for the database work in this batch. The change had a smaller effect on small libraries and on scans that rebuild the whole index.

## What changed

[Episode hydration](../apps/server/src/hydrate.rs) updates the search index once per episode while holding the server's shared database writer. Previously, [index_item](../apps/server/src/search.rs) deleted the old entry by `item_id`. SQLite had to scan the search table each time because [the FTS5 definition](../apps/server/migrations/019_search.sql) marks that column `UNINDEXED`.

Both full rebuilds and individual updates now set the FTS5 `rowid` to the catalog item's ID. SQLite can locate the old entry directly with `WHERE rowid = ?`. The existing `item_id` column, indexed text and search API stay in place.

[Migration 028](../apps/server/migrations/028_search_rowids.sql) rebuilds the search entries from the catalog once, inside the migration transaction. Older databases can have the correct number of rows while the row IDs point to different titles. Updating the delete statement alone could erase another title's entry. A single conversion of the largest fixture took 3.23 seconds, excluding the backup.

## Measurements

The initial benchmark measured a **29×** speedup on the largest fixture. It compared the server SQL present at `b58d831f` with the direct lookup prototype. The paired SQL replay used SQLite 3.53.1 on Linux with the server's WAL settings. Each catalog contained groups of one series, one season and 23 episodes, with gaps in the IDs. Seasons are excluded from search.

| Catalog items | Search rows | Previous median | New median | Speedup |
| ---: | ---: | ---: | ---: | ---: |
| 1,000 | 960 | 32.9 ms | 16.4 ms | 2.0× |
| 10,000 | 9,600 | 205.3 ms | 25.0 ms | 8.2× |
| 50,000 | 48,000 | 617.2 ms | 21.3 ms | 29.0× |

Each comparison used two copies of the same fixture, one warm-up per copy and ten timed pairs in alternating order. Each batch included episode lookup, title and metadata updates, artwork replacement and search maintenance. Ratios compare median elapsed times. At 50,000 items, all ten pairs improved and seven exceeded 10×. In a separate untimed deletion, SQLite VM progress callbacks at one-instruction intervals fell from 720,089 to 96.

A second ten-pair replay read the SQL directly from the edited server file and ran migration 028 on an existing index. At 50,000 items the median fell from 1,426 ms to 90 ms (**15.9×**). Host load varied between runs. The deletion callback counts were identical across the two experiments.

A separate Bun 1.4.4 replay with SQLite 3.53.4 included [the final index rebuild after a changed scan](../apps/server/src/scan/run.rs). The median of three batches at 50,000 items fell from 2.24 s to 1.48 s (**1.5×**). Neither replay includes directory traversal, network fetches, media probing or Rust scheduling. These results do not establish a speedup for the complete scan, search queries, playback or application startup.

## Correctness checks

The paired replay compared the logical rows in `items`, `item_metadata`, `artwork` and `item_search`, checked FTS integrity and compared matching episode IDs. Equal-score ordering was outside the comparison.

The regression test starts with conflicting legacy row IDs, migrates the database, refreshes a movie twice and repeats the check after a full rebuild. It checks that stale names disappear and the other movie stays searchable. Run it from the repository root with the following command.

```sh
cargo test --locked --manifest-path apps/server/Cargo.toml search::tests
```
