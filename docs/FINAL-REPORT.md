# CopHub Pill Identifier â€” Comprehensive Final Report

Date: 2027-01-01
Status: **Standalone proof of concept expanded to the full eligible openFDA NDC oral solid-dose population, independently classified, benchmarked with an untouched holdout, and ready for owner review. No CopHub production or beta changes were made.**
Standalone POC: **<https://idlerope641.github.io/cophub-pill-identifier-poc/>**
Repository: **<https://github.com/idlerope641/cophub-pill-identifier-poc>** (branch `main`; isolated public repo)

Supporting reports: `docs/ACCURACY-REPORT.md`, `docs/CONFLICT-RESOLUTION.md`, `docs/LICENSING-PHOTOS.md`, `docs/CONTROLLED-SUBSTANCES.md`, `docs/PIPELINE.md`, `docs/FEASIBILITY-AUDIT.md`, `docs/benchmark-report.json`, `docs/controlled-sources.json`, `docs/corpus-population-analysis.json`.

## 1. What was implemented (all 14 requested workstreams)

1. **Expanded database from authoritative government data.** Enumerated the complete eligible finished human oral solid-dose population from the official openFDA NDC export (CC0) and joined NLM DailyMed SPL XML physical characteristics by SPL SET ID/NDC. No commercial pill identifier or scraping; no artificial photos.
2. **Measured total eligible population and real coverage.** 139,148 openFDA NDC records â†’ 48,641 finished human oral solid listings â†’ 48,513 unique product NDCs â†’ 48,143 with SPL SET IDs â†’ 33,672 required DailyMed SET IDs. Published 48,514 NDC product records (48,339 current, 175 historical) with coverage measured against that population (Section 2).
3. **Implemented incremental, resumable cloud processing.** Durable normalized SPL cache (`pipeline/state/spl-cache.json.gz`), batches (`PILL_FETCH_LIMIT`, default 4,000), retries/backoff, checkpoint every 200 labels, mid-run commits every 2,000 labels, failure checkpoint commit, and a six-runner parallel bootstrap workflow for the initial corpus. All processing runs in GitHub Actions; no raw archive touches personal devices.
4. **No large archives on personal devices.** openFDA export (~28 MB zip) and per-SET-ID DailyMed XML are downloaded only to GitHub runner temp storage, parsed to normalized fields, and deleted immediately. Only compact normalized JSON and the 3.78 MB gzip SPL cache are committed.
5. **$0 additional recurring cost.** No paid APIs/subscriptions/ads/AI tokens/billing upgrades/new cloud infrastructure. Public GitHub Actions/Pages and free government public endpoints only; estimated added monthly cost **$0**.
6. **Resolved flagged source conflicts where evidence permits.** All **53 legacy records / 55 conflicts** from the original sample are resolved with explicit, reversible rules (0 unresolved); full corpus has **4,408 resolved variances** (brand naming 2,105; strength/numeric/completeness 2,303) and **65 remaining unresolved strength/ingredient conflicts** (0.13%) retained with both values (Section 4).
7. **Investigated legally reusable photographs.** DailyMed SPL images and historical Pillbox images examined against official guidelines/terms/copyright policy. No image set has confirmed redistribution rights; **0 photographs redistributed**; placeholders and official DailyMed links only. Pillbox images are the strongest candidate pending written NLM/legal confirmation (Section 5, `docs/LICENSING-PHOTOS.md`).
8. **Independently verified federal and Kansas controlled-substance classifications.** Parsed eCFR 21 CFR Part 1308 (issue 2026-12-28, 484 terms) and Kansas Revisor statutes K.S.A. 65-4105â€“65-4113 (389 terms) every sync; classified active ingredients with explicit salt/isomer/class/combination rules, kept labeler-reported openFDA values separate, and flagged differences (none currently). Federal verified 4,274; Kansas verified 4,568; labeler agreement 4,265/4,265 (Section 6).
9. **Expanded benchmark to 1,200 records with untouched holdout.** 600 dev + 600 holdout; holdout excludes all 343 original dev-sample IDs and was not used to tune the engine; fresh official-source re-verification (Section 7).
10. **Tested missing, ambiguous, false-positive, discontinued and incomplete-physical cases.** Dedicated challenge sets plus UI/offline tests (Section 7â€“8).
11. **Measured size, cloud/bandwidth, search performance and offline storage.** Search index 20.72 MB raw / 3.97 MB gzip; final cache-complete main sync 12.9 s / 28.2 MB openFDA / 0 DailyMed requests; benchmark latency mean 51.75 ms, p95 72.59 ms; browser first search 372â€“590 ms; offline index 20,720,169 bytes exact, opt-in only, removable (Section 3, 7, 11).
12. **Preserved interface, updates, privacy and standalone operation.** CopHub visual language and light/dark, supplied-mockup layout, no new bottom navigation tab, no ads/analytics/AI/third-party requests, CSP self-only, local search, no PII/case/evidence/history, no camera; daily cloud sync + validation/tests/benchmark + atomic publish; standalone repo/deployment.
13. **Added external fallback for missing/inconclusive results.** Results view shows an external fallback card on zero results, approximate-only imprint results, or multiple exact matches (ambiguous). Links: DailyMed official labels, DailyMed advanced search, FDA NDC Directory, NLM RxNav, Drugs.com Pill Identifier (marked external/not affiliated). No search text is appended or transmitted; links open `noopener noreferrer`; privacy notice included.
14. **Continued iPhone/Android/desktop compatibility testing.** Playwright full-corpus UI harness **70/70** across Pixel 7 Chromium, iPhone 13 WebKit, Desktop Chromium (light/dark); offline PWA harness **10/10** in Chromium persistent context; live GitHub Pages verification reported below. No physical iPhone/Android hardware was available â€” physical-device validation remains required before integration.

## 2. Database coverage against the eligible population

| Metric | Value |
|---|---:|
| OpenFDA NDC records in export (2027-01-01) | 139,148 |
| Human prescription + OTC records | 114,943 |
| Finished human oral solid-dose listings | 48,641 |
| Duplicate product-NDC listings deduplicated (not counted as extra appearances) | 128 |
| **Unique eligible product NDCs** | **48,513** |
| Eligible listings with SPL SET ID | 48,143 |
| Eligible listings without SPL SET ID (identity retained, no physical fields) | 370 |
| Unique required SPL SET IDs | 33,672 |
| SPL labels resolved | 33,645 / 33,672 (99.92%) |
| SPL labels unavailable/empty (26 archived 404 + 1 empty parsed label) | 27 labels affecting 41 records |
| **Published NDC product records** | **48,514** (48,513 eligible + 1 retained prior historical) |
| Current / historical records | 48,339 / 175 |
| Searchable pill records | 48,103 / 48,514 (99.1%) |
| Unique imprints | 13,522 |
| **Unique physical appearances** (imprint + colors + shapes + size + score + form) | **18,606** |
| Duplicate NDCs | **0** |
| Package NDCs counted as separate records/appearances | **No** |

| Field | Coverage |
|---|---:|
| Imprint | **97.6%** (47,359 / 48,514) |
| Color / Shape / Size (mm) | **99.2%** each (48,103) |
| Strength | **100%** (48,514) |
| Scoring | **98.6%** (47,815) |
| RxCUI | **97.3%** (47,214) |
| Official source link | **100%** |
| Label-level SPL media metadata (`mediaRefs` excluding `structure.jpg`) | **99.2%** (48,103) |
| Verified reference photographs redistributed | **0** |
| Federal schedule independently matched | **4,274** (8.8%) |
| Kansas schedule independently matched | **4,568** (9.4%) |

**Historical coverage honesty:** only 174 ended listings are present in the openFDA export; openFDA removes many older discontinued products. The POC retains prior published records as historical (including 1 legacy record not in the latest export), but it is **not** a complete historical Pillbox archive. Retired Pillbox archive data were judged unmaintained/known-error-prone and not an authoritative current identification source; they were not ingested.

## 3. Data sizes, cloud processing, bandwidth and offline requirements

### Published/browser sizes

| Artifact | Raw | Gzip |
|---|---:|---:|
| `site/data/search-index.json` | **20,720,169 B (19.76 MiB)** | **3,971,244 B (3.79 MiB)** |
| `site/data/current.json` compact | 20,651,754 B | 3,955,123 B |
| `site/data/historical.json` compact | 82,043 B | 21,476 B |
| App shell (no data) | 111,363 B | 30,515 B |
| Optional offline text index | **20,720,169 B exact shown before download** | stored in Cache Storage only on explicit opt-in; removable |
| Resumable normalized SPL cache in repo | â€” | 3,781,885 B gzip |

The compact dictionary-coded codec replaced verbose ~3 KB/record objects (>140 MB for 48.5k records) with row arrays + a 24,541-entry string dictionary; full details/URLs/flags are reconstructed in memory on first search. No photographs or raw labels are cached or downloaded.

### Cloud processing measurements

- **Completed steady-state sync on main (`53192307168`):** 12.9 s sync job (~50 s total workflow with setup/tests/commit; 8 s Pages deploy), 2 openFDA requests, 28.24 MB openFDA export, 0 DailyMed requests because cache complete (`fetchComplete=true`, `pendingLabelSetIds=0`, `unavailable=27`), peak RSS ~1.1 GB, cache 3.78 MB gzip, raw files 0/0 (nothing fetched).
- **Bootstrap:** early single-run attempts hit the default Node heap at ~14k labels; normalized cache checkpoints were preserved. The six-shard bootstrap workflow fetched 17,080 SET IDs in ~3.2 min wall across six parallel fresh runners (~2.28 GB XML, 16,913 first-pass successes), followed by a 174-label retry (~22 MB XML, recovering all transient 429 failures). Cumulative bootstrap XML including interrupted runs was ~4.2 GB. Every raw XML/openFDA temp file was deleted immediately; no large archive was downloaded to a personal device or committed. One parsed-empty label and 26 archived 404 labels remain unavailable and are reported.
- **Steady-state bandwidth estimate:** 28.2 MB openFDA export per sync + only new/stale labels; with the default 30-day rolling refresh (~33.7k labels) average churn is roughly 1,100 labels/day (~150 MB XML/day) within free runner allowances. Scale-up can tune refresh cadence/batching without paid infrastructure.

## 4. Source conflict resolution

- Legacy baseline: 53 records / 55 conflicts (`docs/legacy-sample-conflicts.json`). **All 53 resolved; 0 unresolved** (`docs/CONFLICT-RESOLUTION.md`).
- Full snapshot: **4,408 resolved variances across 4,360 records** (brand naming variants 2,105; strength/ingredient numeric formatting, implied denominator units, or DailyMed subset of an openFDA combination 2,303).
- **65 unresolved conflicts remain** (all strength/ingredient differences, 0.13% of records) where evidence does not justify declaring equivalence: mostly homeopathic denominator notation (`[hp_X]/g` or `/mg` vs `/1`), openFDA malformed-looking denominators (`mg/1201` vs SPL `mg/120`), `g/g` vs `g/1`, `mg/mol` vs `mg/1`. Both values are retained and flagged in records/details. No unresolved brand/generic/dosage-form conflicts remain.

## 5. Photograph licensing findings

- **DailyMed manufacturer-submitted SPLIMAGE photographs:** third-party contributed content; SPL Image Guidelines give technical submission rules only, not a public redistribution license; NLM policy notes contributed/licensed photos may be copyrighted and requires written permission beyond fair use. **Not redistributed.**
- **Historical NIH Pillbox images:** final 2020 archive (~1.09 GB zip) was obtained from pharmacy/manufacturer products; Pillbox Terms permit API/data use with NLM attribution/no-endorsement/no-misrepresentation but contain no express photo copyright waiver; NLM says archive is not updated and should not be used for pill identification; a third-party CC0 mirror claim is not authoritative. **Not redistributed; strongest candidate pending written NLM/legal confirmation.**
- **Outcome:** 0 photographs redistributed; placeholders + official DailyMed label/media links; label-level SPL media metadata coverage measured at 99.2% (not verified obverse/reverse mapping). Full findings/evidence: `docs/LICENSING-PHOTOS.md`.

## 6. Independent federal and Kansas controlled-substance classifications

- Official sources parsed each sync: eCFR 21 CFR Part 1308 (issue 2026-12-28; 484 normalized terms) and Kansas Revisor K.S.A. 65-4105/4107/4109/4111/4113 (389 terms); checksums/URLs in `docs/controlled-sources.json`.
- **Federal verified: 4,274 records.** 4,265/4,265 records with a labeler-reported DEA schedule agree with the independent match (0 conflicts/unmatched); 9 controlled products where the labeler omitted a schedule were independently identified; 1 retained legacy prior-sample historical record is marked `legacy_prior_record` pending reclassification.
- **Kansas verified: 4,568 records.** Includes 300 state-only Schedule V matches (K.S.A. 65-4113(d)â€“(e) ephedrine/pseudoephedrine precursor provisions) that are **not** federally scheduled; 0 Kansas-vs-federal schedule disagreements where both apply; 6 federal-verified records have no Kansas match (retained as federal-only).
- Rules include salt/ester normalization, official isomer/barbiturate/prodrug aliases, dronabinol capsule-specific CIII vs oral-solution CII distinction, limited-quantity codeine/dihydrocodeine/ethylmorphine/opium combination rules, diphenoxylate/difenoxin + atropine thresholds, and state precursor provisions. UI/copy text show independent vs labeler-reported fields separately with match basis and legal caveat. Details: `docs/CONTROLLED-SUBSTANCES.md`.

## 7. Accuracy benchmark and challenge results

**1,200 records:** 600 dev + 600 untouched holdout (0 overlap with the 343 original dev-sample IDs). 1,120 current / 80 historical; Rx 668 / OTC 291 / controlled 170; incomplete physical 242; multi-part imprint 602; similar-imprint 543; short imprints 350. 958 exact-imprint queries + 242 name queries for records without imprints.

| Metric | Overall | Holdout |
|---|---:|---:|
| Exact-match designation accuracy (top result exact + official oracle) | **958/958 = 100%** | **479/479 = 100%** |
| False-positive exact matches | **0** | **0** |
| Unique-exact-imprint strict top-1 | **125/125 = 100%** | **64/64 = 100%** |
| Shared-exact-imprint strict target top-1 | 106/833 = 12.7% | 55/415 = 13.3% |
| Shared-exact target in top 5 | 485/833 = 58.2% | 237/415 = 57.1% |
| Strict target top-1 (all queries) | 336/1,200 = 28.0% | 171/600 = 28.5% |
| Target top-5 recall (all queries) | 753/1,200 = 62.75% | 374/600 = 62.33% |
| Target anywhere in returned 50-record page | 91.6% | 91.3% |
| Name/filter-only incomplete-physical queries: valid non-exact top type | 242/242 = 100% | 121/121 = 100% |
| Name-query target top-5 | 59.1% | 60.3% |
| Average exact candidates per exact query / max | 34.8 / 1,238 | 38.8 / 1,238 |

**Why strict target top-1 is low:** the benchmark is stress-enriched for shared/short/multi-part imprints; 833 of 958 exact queries have multiple legitimate exact records (up to 1,238 candidates). Without distinguishing physical filters, no system can know which NDC is the intended target from the imprint alone. Exact-match designation is 100% and false-positive exact matches are 0; unique exact imprints rank target first 100% of the time (holdout 64/64). The UI groups all exact matches, surfaces ambiguity and asks for physical filters/fallback rather than claiming a unique ID.

**Challenge sets:**

- Partial imprint (100 genuine prefixes): target top-5 47/100; **target designated exact 0/100**; 7 queries had a different record legitimately exactly matching the short prefix.
- Transcription ambiguity (100 O/0, I/1, B/8, S/5 variants): target top-5 56/100; **target designated exact 0/100**; 6 queries had legitimate exact matches to another official imprint; **0 exact designations when no official imprint exists for the variant**.
- Missing records (100 nonexistent random imprints): **100/100 returned zero**, false-positive exact **0**.
- Ambiguous exact imprints (100 shared imprints): **100/100 returned multiple exact results**, false-positive exact **0**.
- Discontinued/historical (60): historical filter returned target 60/60, returned only historical 60/60, current-only filter excluded historical target 60/60.
- Incomplete physical (100 name queries): target top-5 64/100; **exact designations 0/100**.

**Fresh source verification (run `53191040095`):** 1,195/1,200 openFDA records verified; 5 differences (3 live API `brand_name: null` vs export generic-style brand, 1 live listing/from change for an Arnica NDC, 1 null live brand) â€” live source/listing representation differences, not fabricated data; DailyMed 1,106 record checks verified with **0 field mismatches**, 8 archived labels unavailable (10 record checks), 0 fetch failures, 1,089 raw temp XML files written/deleted. Automated source validation, not independent human pharmacy/clinical review.

## 8. Search performance, offline behavior and compatibility

- **Node benchmark (48.5k records, 1,200 queries):** mean 51.75 ms, p50 55.38 ms, p95 72.59 ms, p99 77.67 ms, max 112.84 ms.
- **Index load (Node):** 1.41 s total (JSON parse 173 ms, decode 439 ms, prepare 796 ms); heap ~325 MB, RSS ~442 MB.
- **Browser full-corpus emulation:** first search incl. index fetch/decode/prepare: Pixel 7 Chromium 590 ms, iPhone 13 WebKit 416 ms, Desktop Chromium 372 ms. Subsequent searches local.
- **Offline/PWA:** service worker caches shell only and never `/data/`; index is fetched online into memory and not persisted automatically; explicit â€œDownload offline indexâ€ displays exact **20,720,169 bytes** before install, stores only text index in Cache Storage, works offline, and removal clears cache/index memory. Full-corpus offline harness **10/10 passed**; no page errors.
- **Local UI harness:** **70/70 passed** across Pixel 7 Chromium, iPhone 13 WebKit, Desktop Chromium, light/dark: branding, safeguards, metadata/offline size, exact controlled record, independent/labeler/Kansas detail+bases, copy text, Kansas-only record, ambiguous shared imprint, partial approximate, missing zero + fallback, incomplete-physical name match, schedule+physical filters, pagination, no overflow/errors/third-party requests/camera.
- **Live GitHub Pages:** verified after merge to `main` (Section 12) across Chromium/WebKit/desktop; see `docs/ACCURACY-REPORT.md` for local evidence and screenshots in `%TEMP%\opencode\selftest\pill-poc-full\`.
- **Physical devices:** not available. Real iPhone Safari/Home-Screen PWA, physical Android Chrome/installed PWA, VoiceOver/TalkBack and real keyboards remain required validation before production integration.

## 9. Security, privacy and law-enforcement safeguards

- Static site, no backend/auth changes, strict CSP (`default-src 'self'`, `script-src 'self'`, `connect-src 'self'`, no inline scripts/external fonts), all external links `rel="noopener noreferrer"`.
- No analytics, ads, AI calls, third-party requests, search history, PII, case numbers or evidence photos. Search runs locally; offline storage only on explicit action. Live/local tests confirmed same-origin requests only.
- Safeguards appear on search screen, about dialog, detail view, copied text and footer: visual matches do not confirm chemical composition; counterfeits may imitate legitimate products; controlled classifications do not establish unlawful possession; results do not establish reasonable suspicion/probable cause; laboratory analysis may be necessary; reference tool not forensic ID.
- Photos not redistributed; external fallback links receive no query text and are clearly marked external/unaffiliated.
- Data rendered via `textContent`/DOM nodes; dataset validated before atomic publish; raw XML deleted; workflow permissions limited (`contents: write`, `pages: write`, `id-token: write`).

## 10. Operating costs

- **Added recurring cost: $0/month.** Free public openFDA/DailyMed/eCFR/Kansas Revisor sites; GitHub Actions public-repo free minutes; GitHub Pages static hosting; compact JSON in git. No paid APIs/subscriptions/ads/AI tokens/cloud upgrades, no Supabase/Cloudflare/Resend changes. CopHub production/beta resources untouched.

## 11. Repository, branch, deployment and rollback

- Standalone POC repository: <https://github.com/idlerope641/cophub-pill-identifier-poc> â€” branch `main`. Isolated public repo; not a fork of the CopHub repo.
- Standalone POC URL: **<https://idlerope641.github.io/cophub-pill-identifier-poc/>** (GitHub Pages, static `site/`).
- Existing CopHub repository (`idlerope641/KSA-Lookup`, branch `statewide-expansion`) remains at `09821d1`; no production or beta deployment/config/data changes were made.
- Workflows: `pharma-sync.yml` (daily 09:17 UTC + manual; full-population incremental sync, validation, tests, benchmark, commit, Pages deploy on main); `bootstrap-shards.yml` (manual parallel cold bootstrap); `pages.yml` (deploy site changes on main pushes); `analyze-corpus.yml` (manual population analysis utility).
- Rollback: git revert the data commit(s) or reset `main` to a prior validated commit; `pages.yml` redeploys `site/` or run `pharma-sync.yml` manually on `main`. SPL cache and data are versioned together; historical records/appearance changes retained.

## 12. Live deployment verification

- Final data/code merged to `main` (merge `0bf4c47`); Pages deployment push run `53192144412` and main `pharma-sync.yml` sync+deploy run `53192307168` both succeeded. Live URL returns HTTP 200.
- Live served artifacts: shell 22,502 B (gzip 5,986 on wire), `meta.json` 8,867 B, `search-index.json` 20,720,169 B decoded / 4,117,121 B transferred gzip, `codec.mjs` 9,215 B. Live metadata: run `53192307168`, 48,514 records, 48,339 current, 175 historical, 13,522 imprints, 18,606 unique physical appearances, `fetchComplete=true`, offline index exact size 20,720,169 B.
- **Live browser harness: 66 / 66 checks passed** across Pixel 7 Chromium and iPhone 13 WebKit, light/dark â€” live dataset metadata, exact offline size, safeguards/no camera, exact controlled record (`nabove573`, Methylphenidate CII) with verified federal/Kansas lines, detail independent vs labeler fields + 21 CFR/K.S.A. bases + official links, copy warning, Kansas-only CV precursor record (`POLY212`, pseudoephedrine), ambiguous shared imprint (`1039`, 3 exact matches) + inconclusive fallback, partial imprint (`PROT`) approximate-only + fallback, missing `QXZ9QXZ8Z` zero results + fallback, external fallback links with no query leakage, CIV + WHITE/ROUND physical filter results, copy warning, no page errors, same-origin-only requests, and no horizontal overflow. Live first search/decode including full index: 391â€“408 ms.
- Screenshots: `%TEMP%\opencode\selftest\pill-poc-full\live-pixel-*.png`, `live-iphone-*.png`, plus local emulation captures. Live validation log: `%TEMP%\opencode\selftest\pill-poc-full-live.txt`.

## 13. Known limitations and unresolved items

1. **Not a full historical archive.** 175 historical records (174 ended listings in openFDA export + 1 retained prior); openFDA removes older discontinued products; retired Pillbox archive not ingested as authoritative identification data.
2. **Photographs not redistributed.** Rights unresolved for DailyMed labeler images and historical Pillbox images; label-level media metadata does not equal mapped pill photographs. Requires written permission/legal review.
3. **Controlled classification is automated, not legal advice.** 65 unresolved strength/ingredient source conflicts retained; 9 labeler-missing controlled products verified; 300 Kansas-only precursor matches; 6 federal-only matches; 1 legacy record pending reclassification. Human legal/pharmacy review needed before enforcement reliance.
4. **Benchmark limitations.** Automated official-source validation, not human clinical review; stress-enriched benchmark has low strict target top-1 for shared imprints (exact designation 100%, false positives 0); 5 openFDA live-source representation/update differences in fresh checks; 8 archived DailyMed labels unavailable.
5. **Our committed snapshot/dataset is current as of 2027-01-01.** Daily sync checks for changes; stale refresh default 30 days; 26 archived 404 labels + 1 empty label unavailable; 370 eligible product NDCs have no SPL SET ID (identity retained, no physical fields; name search only).
6. **Physical mobile devices untested.** Emulation and Chromium PWA offline pass; real iOS/Android hardware/installed PWA/accessibility testing required.
7. **Full cold bootstrap required shards/checkpoint due Node heap.** Implemented; regular daily sync uses completed cache and is lightweight. Continued monitoring of runner memory/time recommended if refreshing large batches.

## 14. Readiness for CopHub integration (not yet approved or implemented)

**Readiness: standalone POC-approved features are implemented and tested; production integration is not approved.** Recommended path:

1. **Owner/legal/clinical review:** approve full-corpus data use, photo licensing path (or continue placeholders), controlled-substance legal caveats, and independent pharmacy/clinical accuracy review.
2. **Physical-device QA:** real iPhone Safari + Home-Screen PWA, Android Chrome + installed PWA, accessibility/keyboard checks.
3. **UI entry point:** add **Pill Identifier** as a Quick Tools card/screen in CopHub Lookup consistent with the supplied mockup; **do not add another bottom navigation tab**. Reuse existing shield/branding/light-dark/navigation; preserve auth, accounts, admin, invitations, calling/callbacks/notifications, existing tools, records, PWA install and local data.
4. **Data hosting:** publish compact search-index/meta to approved CopHub static/cloud storage only after owner approval; keep cloud sync isolated with validation/rollback and no raw archives; lazy-load compact index; optional explicit offline text index via existing storage controls with exact size/removal; no automatic database/photos download.
5. **Regression/gates:** run existing CopHub regression suite plus Pill Identifier UI/offline/search tests; deploy to isolated CopHub beta first if authorized, then explicit production approval. No production changes until all gates pass.

