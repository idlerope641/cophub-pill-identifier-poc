# CopHub Pill Identifier POC — Coverage, Benchmark & Accuracy Report

Date: 2027-01-01
Dataset sync date: 2027-01-01 (GitHub Actions run 53181236808)
Benchmark report: `docs/benchmark-report.json`

## 1. Actual database coverage statistics

| Metric | Value |
|---|---:|
| Total normalized records | **343** |
| Current records | **264** |
| Historical / discontinued records | **79** (23.0%) |
| Searchable pill records (imprint or color+shape) | **330** (96.2%) |
| Unique searchable imprints | **304** |
| Imprint coverage | **321 / 343 = 93.6%** |
| Color coverage | **330 / 343 = 96.2%** |
| Shape coverage | **330 / 343 = 96.2%** |
| Size (mm) coverage | **330 / 343 = 96.2%** |
| Strength coverage | **343 / 343 = 100.0%** |
| Scoring coverage | **329 / 343 = 95.9%** |
| RxCUI coverage | **326 / 343 = 95.0%** |
| Federal DEA schedule shown from FDA NDC source | **106 / 343 = 30.9%** |
| Kansas controlled-substance classification independently verified | **0 / 343 = 0%** (explicitly marked not independently verified) |
| Official source link coverage | **343 / 343 = 100%** |
| Label-level SPL media metadata present (`mediaRefs`) | **330 / 343 = 96.2%** |
| Verified reference photographs redistributed | **0** (licensing unresolved; placeholders + official links only) |
| Duplicate NDCs | **0** |
| Records with flagged source conflicts | **53** (55 individual conflicts) |
| Source buckets | Rx 97, OTC 90, controlled 78, historical 78 |

Representative sample composition: 10 targeted openFDA queries across tablet, capsule and lozenge forms, prescription/OTC/controlled/historical strata, 300 SPL labels requested (295 retrieved, 5 archived labels returned 404), 43,189,954 XML bytes processed and discarded; 295/295 temporary raw XML files deleted.

## 2. Database and search index sizes

| Artifact | Raw size | Gzip size |
|---|---:|---:|
| `site/data/current.json` | 927,297 bytes (905.6 KB) | — |
| `site/data/historical.json` | 268,842 bytes (262.5 KB) | — |
| `site/data/search-index.json` | **1,003,196 bytes (979.7 KB)** | **87,029 bytes (85.0 KB)** |
| Combined JSON | 2,199,335 bytes (2.10 MB) | — |
| Initial app shell (HTML/CSS/JS/manifest/emblem, no data) | ~96 KB | ~24 KB |
| Data loaded lazily on first search | 1,003,196 bytes | 87,029 bytes if server gzip |
| Optional offline text index | Downloaded only on explicit user action; exact size 1,003,196 bytes displayed before installation; removable in-app | — |

No complete pharmaceutical labeling archive is stored in the repository, on user devices, or in persistent cloud storage. Raw SPL XML was processed only in the GitHub runner temporary directory and deleted immediately.

## 3. Cloud processing requirements (observed)

| Metric | Observed |
|---|---:|
| Cloud runner | GitHub Actions `ubuntu-latest` (free public repository allowance) |
| Sync job duration | **5.9 s** (5.8–7.2 s across runs); workflow total ~31 s including checkout/tests/benchmark/deploy |
| API requests | **310** (10 openFDA NDC queries + 300 DailyMed SPL XML requests) |
| openFDA JSON downloaded | 939,344 bytes (0.90 MB) |
| DailyMed XML downloaded | 43,189,954 bytes (41.2 MB) |
| Peak runner RSS memory | ~261–312 MB across runs |
| Raw temp files written/deleted | 295 / 295 (immediately after parsing; archive never persisted) |
| Benchmark fresh verification | 200/200 openFDA records verified; 194 DailyMed records checked, 187 verified, 7 unavailable archived labels, 0 mismatches, 5 unique label fetch failures |
| Estimated added monthly cost | **$0** (no paid APIs, no paid infrastructure, no AI/token spend) |

## 4. Benchmark methodology (>=200 records)

- **200 records selected deterministically** from the normalized POC dataset strata: 155 current, 45 historical; 55 Rx, 58 OTC, 56 controlled; 22 with incomplete physical characteristics; 104 multi-part imprints; 46 members of similar-imprint groups; 84 brand+generic distinct.
- Queries: **178 exact-imprint queries** (including two-side inputs for a subset of multi-part imprints) and **22 medication-name queries** for records lacking imprint.
- Expectations come from authoritative openFDA NDC and DailyMed SPL fields and were **re-verified against fresh official source reads** in the cloud runner at benchmark time (`scripts/benchmark.mjs --verify-source`). This is automated source validation, **not** independent human pharmacy/clinical review.
- Exact-match accuracy: top result is designated exact and matches the official query fields per an independent exact-match rule (not engine matching code).
- False positives: exact-designated results whose official imprint fields do **not** satisfy the exact query rule.
- Top-result accuracy: strict **target record** at position 1. Because many distinct NDC records legally share short/same imprints and strengths (e.g. `T`, `10`), strict target-NIC top-1 is lower than query-correct exact-match accuracy; top-five recall measures target discovery.

## 5. Benchmark results

### Primary 200-record benchmark

| Metric | Result |
|---|---:|
| Benchmark records | **200** |
| Exact-match accuracy (top result = valid exact match) | **178 / 178 = 100.0%** |
| Top-result accuracy, strict target NDC at position 1 | **181 / 200 = 90.5%** |
| Top-five recall (target record in top 5) | **199 / 200 = 99.5%** |
| False-positive exact matches | **0** |
| Missing records in top 5 | **1** (a record with single-character imprint `T` shared by 36 exact candidates; target appears in results but outside top 5) |
| Missing records in all returned results | **0** |
| Search latency (Node, 200 queries) | mean **0.50 ms**, p50 **0.45 ms**, p95 **1.04 ms**, max **1.35 ms** |

### Separate partial-imprint challenge (40 queries)

- Target record in top 5: **38 / 40 (95.0%)**.
- `anyExact`: 7 queries had an exact match to some *other* record whose imprint exactly contains the partial query; partial matches for the benchmark target were still designated approximate where not exact. No approximate match was presented as confirmed.
- Partial matches are labeled **Approximate match — verify** and never labeled exact unless the query satisfies the exact rule.

### Separate transcription-ambiguity challenge (30 queries)

- Transformed imprints using O/0, I/1, B/8, S/5 substitutions.
- Target record in top 5: **30 / 30 (100.0%)**.
- Exact-designated results: **0 / 30** — all ambiguity matches were designated approximate with the transcription-ambiguity reason.

### Benchmark limitations

- Automated verification against official sources, not independent human clinical/pharmacy review.
- Queries are generated from official labeling physical fields; the benchmark measures retrieval/ranking/designation correctness on the POC sample, not forensic chemical accuracy.
- Strict target-NDC top-1 is inherently ambiguous where multiple NDCs share an identical imprint without distinguishing physical filters; users can narrow with color/shape/size/scoring/manufacturer/schedule filters.
- Single-character/short imprints remain ambiguous; top-five recall was 99.5% and the one miss is documented above.
- Only imprints/characteristics present in the representative POC sample are tested; records outside the sample are not covered.
- Photographs are not redistributed or visually compared in this POC; photograph coverage above is **label-level SPL media metadata**, not confirmed obverse/reverse pill-photo coverage.

## 6. Search engine and UI verification

- Synthetic deterministic search engine tests: **20 / 20 passed** (exact, case, punctuation/spacing, two-side, reversed, partial, ambiguity, ranking, filters, schedule, status, name, pagination, dataset smoke).
- Sync validation / rollback-safety unit tests: **10 / 10 passed** (solid-form allow/exclude, duplicate/malformed/count rejection, conflicts preserved).
- Local Playwright UI regression: **84 / 84 passed** across Pixel 7 Chromium, iPhone 13 WebKit and desktop Chromium, light/dark — search, exact vs approximate, details, warnings, copy reference details, filters, name/manufacturer, pagination, validation, empty state, theme persistence, no third-party requests, no camera requests, no horizontal overflow.
- Local offline/PWA test: **9 / 9 passed** — shell service worker, no automatic index persistence, exact size display, explicit offline download, offline search from cache, removal of offline data.
- Live beta POC on GitHub Pages: **36 / 36 passed** across Pixel 7 Chromium and iPhone 13 WebKit, light/dark — live metadata, safeguards, exact/approximate results, details, copy status, physical filters, no third-party requests, no page errors, no horizontal overflow.
- Live URL: <https://idlerope641.github.io/cophub-pill-identifier-poc/>

## 7. Sync verification and rollback safety

- Scheduled workflow (`.github/workflows/pharma-sync.yml`): daily at 09:17 UTC and manual dispatch; public repository Actions minutes, no additional cloud secrets.
- Successive runs preserved `firstSeenAt` on all 343 repeat records and retained historical records; generated dataset and historical records are versioned in git.
- Forced failure test (`PILL_MIN_IMPRINTS=9999`): sync exited non-zero **before** replacing data files; SHA-256 hashes of all four data files were unchanged. The last validated dataset therefore remains published on failure.
- Validation gates counts, unique IDs, solid oral dosage forms only, required fields, duplicate NDCs, metadata sizes, and minimum imprint coverage before atomic temp-file rename.
- Sync monitoring summary is written to the GitHub Actions run summary; no officer search histories or PII are collected.
- Benchmark fresh-source verification: 200/200 openFDA records matched; 187/194 DailyMed records verified with 0 mismatches; 7 records belonged to archived/unavailable labels (reported, not silently replaced).
