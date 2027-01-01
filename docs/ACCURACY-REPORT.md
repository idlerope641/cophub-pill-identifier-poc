# CopHub Pill Identifier POC — Coverage, Benchmark & Accuracy Report

Date: 2027-01-01
Dataset build: `53192307168` (cache-complete full population on main, generated 2027-01-01T20:05:13Z; same record counts/snapshot as `53191642721`)
Benchmark run: `53191040095` (benchmark generated 2027-01-01T19:57:52Z; same dataset snapshot)
Raw benchmark data: `docs/benchmark-report.json`
Conflict audit: `docs/CONFLICT-RESOLUTION.md`

## 1. Actual database coverage

### Eligible population (authoritative openFDA NDC export, 2027-01-01)

| Population measure | Count |
|---|---:|
| Total openFDA NDC records in export | 139,148 |
| Human prescription + OTC records | 114,943 |
| Finished human oral solid-dose listings (tablet/capsule/lozenge/pill variants, oral routes) | 48,641 |
| Duplicate product-NDC listings deduplicated (one NDC product record per unique product NDC) | 128 |
| **Unique eligible product NDCs** | **48,513** |
| Eligible listings with an SPL SET ID | 48,143 |
| Eligible listings without an SPL SET ID (identity retained, no SPL physical fields) | 370 |
| Unique required DailyMed SPL SET IDs | 33,672 |
| SPL labels resolved with normalized physical/label data | 33,645 / 33,672 (99.92%) |
| SPL labels unavailable/empty (26 archived HTTP 404 + 1 parsed empty label) | 27 labels affecting 41 eligible records |

### Published normalized dataset

| Metric | Value |
|---|---:|
| **Total NDC product records** | **48,514** (48,513 eligible snapshot + 1 retained prior historical record) |
| Current records | **48,339** |
| Historical / discontinued records | **175** (174 ended listings in the openFDA export + 1 retained prior-sample historical record) |
| OpenFDA bucket counts (exclusive precedence: historical > controlled > OTC > Rx) | Rx 34,354 · OTC 9,733 · controlled 4,253 · historical 174 |
| Package-NDC identifiers counted as separate records/appearances | **No** — package NDCs are stored only as an array on the product record |
| Duplicate NDCs | **0** |
| Searchable pill records (has imprint or color+shape) | **48,103 / 48,514 = 99.1%** |
| Unique imprints | **13,522** |
| **Unique physical appearances** (distinct imprint + color set + shape set + size + score + dosage form) | **18,606** |
| Imprint coverage | **47,359 / 48,514 = 97.6%** |
| Color coverage | **48,103 / 48,514 = 99.2%** |
| Shape coverage | **48,103 / 48,514 = 99.2%** |
| Size (mm) coverage | **48,103 / 48,514 = 99.2%** |
| Strength coverage | **48,514 / 48,514 = 100.0%** |
| Scoring coverage | **47,815 / 48,514 = 98.6%** |
| RxCUI coverage | **47,214 / 48,514 = 97.3%** |
| Official source link coverage | **48,514 / 48,514 = 100.0%** |
| Labeler-reported DEA schedule present | **4,265 / 48,514 = 8.8%** |
| Independently verified federal schedule (21 CFR 1308) | **4,274 / 48,514 = 8.8%** (4,265 agree with labeler + 9 independently found where labeler omitted) |
| Independently verified Kansas schedule (K.S.A. 65-4101 et seq.) | **4,568 / 48,514 = 9.4%** (includes 300 state-only Schedule V pseudoephedrine/ephedrine precursor matches) |
| Labeler vs independent federal agreement | agree **4,265** · labeler missing **9** · conflicts **0** · labeler-reported unmatched **0** · both not listed **44,239** · retained prior record not reclassified **1** |
| Missing physical characteristics (no imprint, color, shape, or size; no SPL label) | 411 records |
| SPL label unavailable/failed records | 41 records |
| Label-level SPL media metadata present (`mediaRefs` excluding `structure.jpg`) | **48,103 / 48,514 = 99.2%** |
| Verified reference photographs redistributed | **0** (licensing unresolved; placeholders + official links only) |

**Historical coverage limitation:** the openFDA NDC export contains only 174 ended solid oral listings; openFDA removes many older discontinued listings. Complete historical Pillbox archives are retired, unmaintained, carry known errors and are not an authoritative current identification source; they were not used as an identification database. The POC therefore covers the entire eligible current openFDA snapshot population plus every ended listing present, and preserves prior published records as historical, but it is **not a complete historical Pillbox replacement archive**.

## 2. Source conflict resolution

- Original 343-record sample baseline: **53 records / 55 flagged conflicts** (`docs/legacy-sample-conflicts.json`). **All 53 are resolved with explicit evidence rules; 0 remain unresolved.**
- Full dataset: **4,408 resolved source variances across 4,360 records** (brand-name naming variants 2,105; strength/ingredient numeric/completeness variances 2,303).
- **65 unresolved strength/ingredient conflicts remain flagged** (0.13% of records), all involving genuine formatting/content ambiguity (e.g., homeopathic denominator notations `/g` vs `/1`, openFDA malformed-looking denominators such as `mg/1201` vs SPL `mg/120`, `g/g` vs `g/1`, or openFDA `mg/mol` vs SPL `mg/1`). These are retained with both values rather than silently resolved. No unresolved brand, generic or dosage-form conflicts remain.
- Full audit: `docs/CONFLICT-RESOLUTION.md`.

## 3. Database and application sizes

| Artifact | Raw | Gzip |
|---|---:|---:|
| `site/data/search-index.json` (compact dictionary-coded, all records) | **20,720,169 bytes (19.76 MiB)** | **3,971,244 bytes (3.79 MiB)** |
| `site/data/current.json` (compact partition) | 20,651,754 bytes | 3,955,123 bytes |
| `site/data/historical.json` (compact partition) | 82,043 bytes | 21,476 bytes |
| Combined site data JSON | 41,453,966 bytes (39.53 MiB) | 7,947,843 bytes (7.58 MiB) |
| App shell (HTML/CSS/JS/ESM/codec/SW/manifest/emblem, no data) | 111,363 bytes (108.8 KiB) | 30,515 bytes (29.8 KiB) |
| Lazily loaded search index on first search | 20,720,169 bytes | 3,971,244 bytes if gzip-enabled |
| Optional offline text index (explicit opt-in only) | **20,720,169 bytes exact shown before download** | stored in browser Cache Storage; removable |
| Resumable normalized SPL cache (`pipeline/state/spl-cache.json.gz`) | — | 3,781,885 bytes (33,690 label entries) |
| Dictionary entries in compact index | 24,541 | — |

No raw SPL XML, openFDA export archive, photographs or complete labeling archive is committed, cached by the service worker, or persisted in browser storage automatically.

## 4. Cloud processing, bandwidth and cost (observed)

### Completed steady-state sync (run `53192307168`)

| Metric | Observed |
|---|---:|
| Runner | GitHub Actions `ubuntu-latest` (public-repository free minutes) |
| Sync job duration (openFDA download + selection + classification + build + validation) | **12.9 s** |
| Total workflow including setup/tests/commit (benchmark disabled) | ~50 s |
| API requests | 2 openFDA requests |
| openFDA NDC export downloaded | 28,241,540 bytes (26.93 MiB) |
| DailyMed XML requests this run | 0 (cache complete; fetchComplete=true) |
| Runner peak RSS (after build) | ~1.16 GB |
| SPL cache committed | 3,781,885 bytes gzip |
| Raw archive persisted | **No** |

### Full-corpus bootstrap (resumable, parallel shards)

- Initial single-run attempts encountered a Node heap limit at ~14,000 labels, confirming the need for incremental batches. The cache was persisted (`chore(state)` commits), and the remaining labels were fetched across six fresh cloud runners via `bootstrap-shards.yml`:
  - 17,080 SET IDs attempted, 16,913 fetched in the first shard pass (~2,275 MB XML, max shard 194.1 s; ~3.2 min wall across six runners), 167 failures (mostly HTTP 429 rate limiting on 3 shards).
  - A retry pass attempted the 174 transient/retried labels (~22.2 MB XML, ~1.3 s), resolving all transient 429 failures; only 26 archived 404 labels and 1 empty label remain unavailable.
  - Earlier interrupted runs processed ~1,900 MB XML; cumulative bootstrap XML processed ~4.2 GB, every raw XML file written to runner temp storage and deleted immediately (`rawFilesWritten === rawFilesDeleted` in every sync run). No raw archive was downloaded to a personal device or committed.
  - Workflow `pharma-sync.yml` now supports resumable default batches (`fetch_limit=4000`, `0=all due`), periodic cache checkpoints every 200 labels, mid-run checkpoint commits every 2,000 labels, and a failure-step checkpoint commit.
- **Steady-state daily estimate:** one 28.2 MB openFDA export + only new/stale SPL labels. With a 30-day rolling refresh of ~33.7k labels, average churn is ~1,100 labels/day (~150 MB XML/day); actual usage depends on label changes. All within free public-runner allowances.

### Benchmark fresh-source verification (run `53191040095`)

- 1,200 benchmark records checked; **1,195/1,200 openFDA records verified**, 5 field mismatches explained below.
- 1,116 DailyMed record checks: **1,106 verified with 0 field mismatches**; 8 unavailable archived labels covering 10 record checks; 0 fetch failures; 1,089 raw XML temp files written/deleted.
- The 5 openFDA differences: 3 records where the live API returned `brand_name: null` while the export had a generic-style brand string; 1 record where the live API listing differed (`Arnica Montana 30C` / `PELLET` vs export `Arnica Relief` / `TABLET`); 1 record (`65862-011`) with `brand_name: null` live. These reflect live source representation/update differences (and duplicate-listing selection where openFDA has multiple listings for a product NDC), not fabricated data or SPL physical-field mismatches; stored values remain those from the official export snapshot.

### Estimated monthly recurring cost

**$0 added recurring cost.** No paid APIs, subscriptions, ads, AI/token inference, paid cloud plans or new infrastructure. GitHub Actions public-repo minutes, GitHub Pages, FDA openFDA, NLM DailyMed and official eCFR/Kansas Revisor sites are free public services. Only compact normalized data is committed.

## 5. Benchmark methodology (1,200 records, untouched holdout)

- **1,200 records** selected deterministically from the published snapshot with stratified stress coverage: 600 dev + 600 **holdout**; current 1,120 / historical 80; Rx 668 / OTC 291 / controlled 170; federal verified 170 / Kansas verified 179; incomplete physical 242; multi-part imprint 602; similar-imprint-group members 543; short imprints 350; brand+generic distinct 387.
- **Holdout integrity:** the holdout excludes all 343 IDs from the original representative sample used to develop/tune the POC engine (`docs/dev-sample-ids.json`); **0 overlap** with the original dev sample; holdout was not used to tune matching logic. Dev split had 27 records from the original sample (rest are new full-corpus records).
- Queries: 958 exact-imprint queries (including two-side inputs for multi-part imprints) + 242 medication-name queries for records without an imprint.
- Expectations come from official openFDA NDC and DailyMed SPL fields; benchmark queries are generated from those fields and re-verified against fresh official source reads in the cloud runner when enabled. **This is automated source validation, not independent human pharmacy/clinical review.**
- **Official exact-match oracle** (independent of `site/search.mjs` matching code) determines whether a designated exact result is genuinely exact. Any exact-designated result failing the oracle is a false-positive exact match.

## 6. Primary benchmark results

| Metric | Overall (1,200) | Holdout (600) | Dev (600) |
|---|---:|---:|---:|
| Exact-imprint queries | 958 | 479 | 479 |
| **Exact-match accuracy (top result exact + official oracle)** | **958 / 958 = 100.0%** | **479 / 479 = 100.0%** | **479 / 479 = 100.0%** |
| **False-positive exact matches** | **0** | **0** | **0** |
| Unique-exact-imprint queries | 125 | 64 | 61 |
| **Unique exact imprint strict top-1** | **125 / 125 = 100.0%** | **64 / 64 = 100.0%** | **61 / 61 = 100.0%** |
| Shared-exact-imprint queries (imprint legally shared by >1 NDC) | 833 | 415 | 418 |
| Shared exact strict target top-1 | 106 / 833 = 12.7% | 55 / 415 = 13.3% | 51 / 418 = 12.2% |
| Shared exact target in top 5 | 485 / 833 = 58.2% | 237 / 415 = 57.1% | 248 / 418 = 59.3% |
| Strict target-NDC at top 1 (all queries) | 336 / 1,200 = 28.0% | 171 / 600 = 28.5% | 165 / 600 = 27.5% |
| Target-NDC top-five recall (all queries) | 753 / 1,200 = 62.75% | 374 / 600 = 62.33% | 379 / 600 = 63.17% |
| Target-NDC anywhere in returned page (50) | 1,099 / 1,200 = 91.6% | 548 / 600 = 91.3% | 551 / 600 = 91.8% |
| Name/filter-only queries for incomplete physical records | 242 | 121 | 121 |
| Name-query valid top match type (name/filter, no false exact) | 242 / 242 = 100.0% | 121 / 121 = 100.0% | 121 / 121 = 100.0% |
| Name-query target in top 5 | 143 / 242 = 59.1% | 73 / 121 = 60.3% | 70 / 121 = 57.9% |
| Average exact-result candidates per exact query (stress-selected) | 34.8 | 38.8 | 30.8 |
| Maximum exact-result candidates for one query | 1,238 | 1,238 | 1,081 |

**Interpretation:** exact-vs-approximate designation is correct on every exact benchmark query (100%, zero false positives, including the untouched holdout). Strict target-NDC top-1 is low on this stress-enriched benchmark because many distinct product NDCs legitimately share the same imprint or short imprint (average ~35 exact candidates per exact query, up to 1,238); with no additional physical filters the target is not distinguishable from other exact matches. When the imprint uniquely identifies a record, the target is top-1 in 100% of cases. Strict target metrics are reported honestly and are why the UI groups exact matches, surfaces ambiguity, and provides physical-characteristic filters.

## 7. Challenge-set results

| Challenge | Records | Result |
|---|---:|---|
| **Partial imprint** (genuine strict prefix of single-part imprint, not exact under oracle) | 100 | Target in top 5: **47 / 100**; **target designated exact: 0 / 100**; 7 queries also had a different record legitimately exactly matching the short prefix; no approximate match was promoted to exact for the target. |
| **Transcription ambiguity** (O↔0, I↔1, B↔8, S↔5 substitutions) | 100 | Target in top 5: **56 / 100**; **target designated exact: 0 / 100**; any exact result: 6 (all legitimate exact matches to another official imprint; **0** exact results when no official imprint exists for the variant). |
| **Missing records** (100 nonexistent random imprint strings) | 100 | **100 / 100 returned zero results**; false-positive exact: **0**. |
| **Ambiguous exact imprints** (imprint shared by ≥2 records) | 100 | **100 / 100 reported multiple exact results**; target in top 5: 56 / 100; false-positive exact: **0**. |
| **Discontinued / historical** | 60 | Historical-status search returned target **60 / 60**, returned only historical records **60 / 60**, current-only status search excluded historical target **60 / 60**. |
| **Incomplete physical characteristics** (missing imprint/color/shape/size; name query) | 100 | Target in top 5: **64 / 100**; exact designations: **0 / 100** (never presented as an exact imprint match). |

## 8. Search performance and memory

- **Node (cloud runner, 1,200 benchmark queries, 48,514 records):** mean **51.75 ms**, p50 **55.38 ms**, p95 **72.59 ms**, p99 **77.67 ms**, max **112.84 ms**.
- **Index load in Node** (JSON parse + decode + prepare): **1.41 s** (parse 173 ms, decode 439 ms, prepare 796 ms); heap used ~325 MB, RSS ~442 MB.
- **Browser local emulation (first search including 20.7 MB raw / 3.97 MB gzip index fetch + decode + engine prepare):**
  - Pixel 7 Chromium: **590 ms**
  - iPhone 13 WebKit: **416 ms**
  - Desktop Chromium: **372 ms**
  - Offline persistent-context Chromium first load/search: **~1.11 s** from cached index.
- Subsequent searches run locally in the browser; no server search endpoint or network call is needed. Optional offline index removal clears Cache Storage and in-memory engine state.

## 9. Verification and testing summary

- Deterministic search engine tests: **20 / 20 passed** (synthetic exact/case/punctuation/two-side/reversed/partial/ambiguity/ranking/filter/status/name/pagination + dataset smoke).
- Sync validation & codec tests: **11 / 11 passed** (solid oral eligibility, duplicate/malformed/count rejection, conflict retention, compact codec round-trip, committed dataset validation).
- Controlled-substance classification tests: **17 / 17 passed** against live official eCFR/Kansas sources (core mappings, state-only precursor, codeine/diphenoxylate combination rules, isomer/barbiturate/prodrug/dronabinol formulation rules, dataset classification presence).
- Local full-corpus UI harness: **70 / 70 checks passed** across Pixel 7 Chromium, iPhone 13 WebKit, and Desktop Chromium (light/dark, exact controlled record, independent vs labeler/Kansas detail, bases, copy text, Kansas-only record, ambiguous shared imprint, partial/approximate, missing/zero results, external fallback links with no query leakage, incomplete-physical name search, verified schedule + physical filters, pagination, no overflow/page errors/third-party requests).
- Local full-corpus offline/PWA harness: **10 / 10 checks passed** (service worker shell, no automatic index caching, exact size shown, explicit download, offline reopen and search, remove, no errors).
- Full-corpus UI screenshots: `%TEMP%\opencode\selftest\pill-poc-full\` (`pixel-search-light/dark.png`, `iphone-search-light/dark.png`, `desktop-search-light/dark.png`, `pixel-detail.png`, `pixel-exact.png`, `pixel-ambiguous.png`, `pixel-missing.png`, `offline-result.png`).
- Live GitHub Pages verification: **66 / 66 checks passed** across Pixel 7 Chromium and iPhone 13 WebKit, light/dark — full dataset metadata (48,514 records), exact offline size 20,720,169 bytes, exact controlled record with independent federal/Kansas classification and bases, Kansas-only CV precursor record, ambiguous shared imprint + fallback, partial approximate-only + fallback, missing zero-result + fallback, CIV + physical filters, no query leakage, same-origin requests only, no page errors or overflow. Live first search/decode 391–408 ms. Screenshots: `%TEMP%\opencode\selftest\pill-poc-full\live-*.png`. Physical iPhone/Android hardware was not available and remains required before integration.
