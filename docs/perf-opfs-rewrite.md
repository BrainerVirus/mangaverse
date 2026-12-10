# Browser OPFS rewrite cost (D6 / FU12)

**Disposition: keep the current durable write path for now.** The reference 50 MB seed came in at
**41.30 ms p50 / 42.30 ms max** for one progress write, below the **100 ms p50 / 250 ms max** triage
budget. One such write still sent **50,290,712 bytes** to OPFS, and the two slots held
**100,581,400 bytes**. This is a desktop baseline, not a mobile release pass.

## Reproduce

From the repo root, after `pnpm install --frozen-lockfile`, build the dependency packages and
ensure the Playwright Chromium browser is installed:

```sh
workit check --name opfs-deps --heavy -- pnpm exec turbo run build --filter=@app/db
# Only if Chromium is missing:
pnpm --filter @app/web exec playwright install chromium
workit check --name opfs-rewrite -- node scripts/perf/opfs-rewrite.mjs
```

The runner emits JSON lines (full output in the Workit log): environment, ordered measurements,
warm-up, p50/max, native byte counts, flush counts and OPFS file sizes. It starts an ephemeral
loopback server and opens a fresh isolated Chromium context for each size. It does not use the
app's origin or local data.

## Method and environment

- Source baseline: `45dec6087aa35ea87009828bde0df9304b305f43`. Measured in headless Chromium
  `159.0.8154.6` (Playwright `1.65.2`), Node `25.9.0`, sql.js `1.17.0` / SQLite `3.54.1`,
  Apple M4 (10 CPUs, 32 GiB RAM), macOS `27.2.1` (Darwin `27.2.0`), APFS SSD. No CPU or network
  throttling and no other requests on the host port; this is not a controlled device-load run.
- The seed uses the real migrations and grows the library 10 titles at a time until SQLite
  `page_count × page_size` reaches the target (decimal MB). Each title has one library entry,
  one provider mapping, 100 chapters, cached metadata for 20 pages on each of the first three
  chapters and eight chapter read states. There are no image bytes or artificial padding.
- Vite bundles the real browser data-host Worker and WASM. The runner imports the fixture
  through the Worker's `open` snapshot request into real OPFS, runs one warm-up write to fill
  the second slot, then sends ten serial `upsertChapterReadState` calls. Each advances the same
  existing progress row; the fixture is signed out, so there is no sync outbox write.
- The timer is page `performance.now()`, from just before sending each port request until
  its matching durable reply. It includes Worker messaging, repository work, SQLite export
  and OPFS flushes. It excludes startup, import and untimed progress readback. It does not
  include UI, leader election, relaying, or competing tabs. The real reader has a 750 ms
  progress debounce and can issue additional serialized writes for resume metadata, reading
  history, or completion; these numbers are for one host call, not a checkpoint or page turn.
- A harness-only Worker wrapper counts actual return bytes from native
  `FileSystemSyncAccessHandle.write` and successful `flush()` calls. Each reply must report
  `flushed: true`, each untimed read must observe the expected new page index, and the count
  must equal one full payload, two 12-byte header writes and three flushes. After the last
  run, `File.size` gives each slot's logical size. Neither the write counts nor file sizes
  measure physical SSD writes, filesystem allocation or other origin storage.

## Results

Milliseconds below are rounded from the runner output. The ten post-warm-up samples are listed
in execution order; no samples or outliers were removed. p50 averages the two middle values.

| Target | Titles / chapters / page rows | SQLite bytes | Warm-up ms | Ten measured writes (ms)                                   | p50 ms | Max ms |
| ------ | ----------------------------- | -----------: | ---------: | ---------------------------------------------------------- | -----: | -----: |
| 10 MB  | 250 / 25,000 / 15,000         |   10,047,488 |       22.3 | 9.5, 9.5, 8.5, 8.1, 7.4, 7.8, 7.5, 7.8, 7.6, 7.3           |   7.80 |    9.5 |
| 50 MB  | 1,280 / 128,000 / 76,800      |   50,290,688 |       62.5 | 41.9, 40.1, 42.3, 41.2, 41.4, 41.8, 40.4, 40.7, 39.1, 41.9 |  41.30 |   42.3 |
| 100 MB | 2,550 / 255,000 / 153,000     |  100,036,608 |      126.0 | 87.3, 90.4, 85.7, 92.6, 84.4, 83.6, 84.6, 83.4, 83.3, 84.2 |  84.50 |   92.6 |

| Target | Payload bytes per write | Header bytes per write | Total bytes per write | Flushes per write | Bytes per slot |  Both slots |
| ------ | ----------------------: | ---------------------: | --------------------: | ----------------: | -------------: | ----------: |
| 10 MB  |              10,047,488 |                     24 |            10,047,512 |                 3 |     10,047,500 |  20,095,000 |
| 50 MB  |              50,290,688 |                     24 |            50,290,712 |                 3 |     50,290,700 | 100,581,400 |
| 100 MB |             100,036,608 |                     24 |           100,036,632 |                 3 |    100,036,620 | 200,073,240 |

Payload bytes scale exactly with the SQLite file size. On this machine, median latency grew
roughly linearly too: the 50 MB and 100 MB seeds were about 5× and 10× larger than the 10 MB
seed, with about 5.3× and 10.8× the median latency. A successful write overwrites only one slot;
with both slots populated, the files hold twice the SQLite bytes plus 24 bytes in headers.

## Keep or fix

Use 50 MB as the reference (FU12's original test size), 10 MB as the smaller case and 100 MB as
the stress case. Keep if the 50 MB p50 is at most 100 ms and its max at most 250 ms across ten
post-warm-up writes; otherwise prioritize a fix. Three serial writes at 100 ms each still leave
450 ms out of a 750 ms debounce interval as headroom; at 250 ms each there is none. This is a
triage heuristic, not a UI latency target or a statistical tail guarantee. The 100 MB warm-up
already took 126 ms even here.

Before W8 ships, repeat on a supported lower-end phone with real device storage and confirm
the checkpoint and quota behavior there. If the reference budget fails, investigate committing
only changed pages or combining the checkpoint's serial writes into one durable worker call.
Keep the durable-reply and torn-write recovery guarantees; this slice changes neither.
