> **Superseded by the comprehensive full-corpus report:** see [`FINAL-REPORT.md`](FINAL-REPORT.md), [`ACCURACY-REPORT.md`](ACCURACY-REPORT.md), and [`CONFLICT-RESOLUTION.md`](CONFLICT-RESOLUTION.md). This document preserves the initial representative-sample POC report for history.

# CopHub Pill Identifier — Final Feasibility & Standalone POC Report

Date: 2027-01-01
Status: **Feasibility supported; standalone POC implemented, cloud-synced and live-verified.** No CopHub production or CopHub beta code/data was changed in this work. Production integration remains pending owner approval and the open items below.

## Quick reference

- Standalone POC URL: **<https://idlerope641.github.io/cophub-pill-identifier-poc/>**
- Isolated repository: **<https://github.com/idlerope641/cophub-pill-identifier-poc>** (branch `main`, public, GitHub Pages)
- Feasibility audit: `docs/FEASIBILITY-AUDIT.md`
- Coverage/benchmark report: `docs/ACCURACY-REPORT.md`; raw benchmark data: `docs/benchmark-report.json`
- Pipeline: `docs/PIPELINE.md`; cloud sync workflow: `.github/workflows/pharma-sync.yml`
- Latest synchronized dataset: 343 records (264 current, 79 historical), generated 2027-01-01 by Actions run 53181236808
- Estimated added recurring cost: **$0**
- Existing CopHub repository (`idlerope641/KSA-Lookup`, branch `statewide-expansion`, commit `09821d1`) was **not modified or deployed** in this work.

## 1. Recommended pharmaceutical data sources

1. **FDA openFDA NDC Directory API** — primary source for NDC, brand/generic names, labeler/manufacturer, active ingredients and strength, dosage form, route, prescription/OTC type, marketing category, marketing start/end dates, RxCUI cross-reference, SPL SET ID, packaging NDCs, and labeler-reported DEA schedule. Free, daily updates, CC0 public domain (except GMDN, not used).
2. **NLM DailyMed SPL XML web services** — primary source for oral-solid physical characteristics absent from openFDA NDC: `SPLIMPRINT`, `SPLCOLOR`, `SPLSHAPE`, `SPLSIZE`, `SPLSCORE`; plus labeler/effective dates and label media metadata. Targeted per-SET-ID API calls avoid multi-GB full archives.
3. **DEA / 21 CFR Part 1308 & Federal Register scheduling actions** — official source for verifying federal controlled schedules; linked from every result. openFDA `dea_schedule` retained with caveat as labeler-reported.
4. **NLM RxNorm/RxNav** — public-domain normalized drug names and RxCUIs; openFDA-supplied RxCUI stored and linked to RxNav. Full RxNorm release ingestion (free UMLS license) not needed for POC; public RxNav API available for future normalization checks.
5. **Kansas controlled-substance classification** — not supplied by federal sources; must be separately ingested/verified from official Kansas statutes/regulations (e.g., K.S.A. 65-4101 et seq., K.A.R. 28-4); left `null`/“Not independently verified” in POC rather than fabricated.

Full source/cadence/legal findings are in `docs/FEASIBILITY-AUDIT.md`.

## 2. Data licensing and redistribution findings

- **openFDA NDC data:** public domain under CC0 1.0 (GMDN exception not relevant). Redistribution permitted; attribution/no-endorsement still shown.
- **DailyMed/NLM labeling data:** U.S. government works are generally not subject to U.S. copyright; NLM asks for source acknowledgement (“Courtesy of the U.S. National Library of Medicine”/NLM attribution), no implied endorsement, and a clear note if data are not the most current. NLM also warns that third-party contributed/licensed content may be copyrighted and NLM cannot guarantee copyright status for every item.
- **Labeler-submitted DailyMed photographs:** not rehosted in the POC. No blanket redistribution permission for labeler-submitted images was established; POC shows placeholders and official DailyMed links. Photographs require written permission/legal review before integration.
- **NIH Pillbox historical images/archive:** public accessibility is not proof of redistribution rights; Pillbox terms/ABOUT/TERMS do not expressly grant broad photo redistribution. Not used in POC.
- **Manufacturer logos/trademarks:** not displayed/redistributed; imprint text only preserved.
- **Commercial pill identifier sites:** never scraped or used.
- **RxNorm:** normalized names/RxCUIs public domain with NLM acknowledgement/no-endorsement; full releases require free UMLS license and carry source-vocabulary restrictions; public RxNav API terms followed, not bulk-ingested.
- **DEA schedules:** official government material; cite/verify current 21 CFR 1308 and Federal Register. POC links official sources.
- Required NLM attribution is shown in the POC footer and About dialog:
  > This product uses publicly available data courtesy of the U.S. National Library of Medicine (NLM), National Institutes of Health, Department of Health and Human Services; NLM is not responsible for the product and does not endorse or recommend this or any other product.

## 3. NIH Pillbox code assessment

- `HHS/pillbox-data-process` is **archived (June 26, 2026)**, read-only, and explicitly warned as historical/unmaintained with possible unpatched vulnerabilities — **not deployed**.
- Old process is Python 2-era, downloads multi-GB/tens-of-GB DailyMed archives (documented ~16 GB zipped / 30+ GB working space), and produces data with known issue classes documented by Pillbox itself (physical-characteristic discrepancies, duplicate/re-labeled NDCs, ambiguous imprints, inconsistent color/shape/scoring, NULL DEA schedule not proving unscheduled).
- Assessment: recreate the concept with modern Node ESM + targeted official APIs + deterministic search; do not port/deploy old Pillbox code. Pillbox served as design/history reference only.

## 4. Actual database coverage statistics

POC representative sample (not full national corpus):

| Metric | Value |
|---|---:|
| Total records | **343** |
| Current | **264** |
| Historical/discontinued | **79** (23.0%) |
| Searchable pill records | **330** (96.2%) |
| Unique imprints | **304** |
| Imprint coverage | **93.6%** (321/343) |
| Color coverage | **96.2%** (330/343) |
| Shape coverage | **96.2%** (330/343) |
| Size coverage | **96.2%** (330/343) |
| Strength coverage | **100%** (343/343) |
| Scoring coverage | **95.9%** (329/343) |
| RxCUI coverage | **95.0%** (326/343) |
| Federal DEA schedule from FDA NDC source | **30.9%** (106/343) |
| Kansas classification independently verified | **0%** (explicitly not verified) |
| Official source links | **100%** |
| Duplicate NDCs | **0** |
| Records with flagged source conflicts | **53** (55 conflicts) |
| Representative strata | Rx 97, OTC 90, controlled 78, historical 78 |

Records with conflicts retain both source values and flags rather than silently overwriting. Missing fields remain `null`/“Not available”; nothing is fabricated.

## 5. Search accuracy benchmark results (>=200 records)

- **200 benchmark records:** 155 current, 45 historical; Rx 55, OTC 58, controlled 56; incomplete physical 22; multi-part imprints 104; similar-imprint-group members 46; brand/generic distinct 84.
- Queries: 178 exact-imprint (including two-side inputs for multi-part imprints) + 22 name queries for incomplete-physical records.
- Fresh official-source re-verification during benchmark: **200/200 openFDA records verified**; **187/194 DailyMed records verified**, 7 records belonged to archived/unavailable labels, **0 field mismatches**.

| Metric | Result |
|---|---:|
| Exact-match accuracy (top result valid exact match) | **178/178 = 100.0%** |
| Strict target-NDC top-1 accuracy | **181/200 = 90.5%** |
| Target top-five recall | **199/200 = 99.5%** |
| False-positive exact matches | **0** |
| Missing target records in top 5 | **1** (single-character imprint `T` shared by 36 exact candidates; target in results, outside top 5) |
| Missing target records in all results | **0** |
| Partial-imprint challenge (40 queries) | target top-5 **38/40 (95.0%)**; no approximate presented as confirmed |
| Transcription-ambiguity challenge (30 queries) | target top-5 **30/30 (100%)**, exact-designated **0/30** |
| Search latency (Node, 200 queries) | mean **0.50 ms**, p95 **1.04 ms**, max **1.35 ms** |

Methodology is automated and source-validated, not independent human pharmacy/clinical review. Full definitions/limitations in `docs/ACCURACY-REPORT.md`.

## 6. Photographic coverage statistics and limitations

- **Verified reference photographs redistributed: 0.**
- **Label-level SPL media metadata present (`mediaRefs` excluding `structure.jpg`): 330/343 = 96.2%.** This is not verified obverse/reverse pill-photo coverage; media may include packaging/other label imagery and is not mapped to a specific NDC strength.
- POC displays a clear placeholder (“Reference photo” / “Photo not available”) and links to the official DailyMed label and media metadata on demand. It never generates artificial photographs, never scrapes commercial sites, never loads entire image libraries.
- Labeler-submitted photograph redistribution rights remain unresolved; historical Pillbox images not used. This is a legal/licensing limitation, not merely technical.

## 7. Database and search index sizes

| Artifact | Raw | Gzip |
|---|---:|---:|
| `site/data/current.json` | 927,297 bytes (905.6 KB) | — |
| `site/data/historical.json` | 268,842 bytes (262.5 KB) | — |
| `site/data/search-index.json` | **1,003,196 bytes (979.7 KB)** | **87,029 bytes (85.0 KB)** |
| Combined JSON | 2,199,335 bytes (2.10 MB) | — |
| Initial app shell | ~96 KB | ~24 KB |
| Initial metadata file | 4,171 bytes (4.1 KB) | — |

Search index is loaded lazily on first search, not automatically persisted; optional offline text index shows exact **1,003,196 bytes** size before download and can be removed in-app. Photographs are never cached.

## 8. Cloud processing requirements (measured)

- Runner: GitHub Actions `ubuntu-latest`, public-repository free allowance; job duration **5.9 s** final (5.8–7.2 s across runs).
- API calls: **310** per sync (10 openFDA NDC queries + 300 DailyMed SPL XML requests); 0.90 MB openFDA JSON + 41.2 MB DailyMed XML processed.
- Temporary raw XML written to runner temp directory and deleted immediately: **295 written / 295 deleted**, peak RSS ~261–312 MB across runs. No raw archive persisted or committed.
- 5 of 300 SPL labels returned 404 archived/unavailable; reported in `meta.json`/`cloud.failures`; 295 labels succeeded.
- No full pharmaceutical archives downloaded onto owner devices or committed to repo. Only compact normalized data (~2 MB) is pulled/committed.

## 9. Automated synchronization verification

- Daily cron (09:17 UTC) + manual `workflow_dispatch`; workflow fetches targeted APIs in cloud, processes temp raw XML, validates, tests, benchmarks, atomically writes JSON, commits data/benchmark to git, deploys GitHub Pages.
- **Successive sync runs verified**: all 343 repeat records retained original `firstSeenAt`; historical/current partitions preserved; git history provides database version history and rollback.
- **Failure/rollback safety verified**: forced validation failure (`PILL_MIN_IMPRINTS=9999`) exited non-zero before writing; SHA-256 of all four data files remained unchanged. Code uses temp-file rename only after validation; validation also checks unique IDs, solid dosage forms, required fields, duplicate NDCs, metadata sizes, and minimum imprint coverage.
- **Benchmark fresh-source verification** succeeded with 0 openFDA mismatches and 0 DailyMed field mismatches (7 archived labels unavailable).
- Monitoring: Actions run summary + `site/data/meta.json` expose sync date/counts/coverage/cloud stats/failures; no user search history is collected. GitHub workflow runs: initial sync 53179610395, benchmark run 53180236343, intermediate runs 53180735739, final verified run **53181236808** (all success).

## 10. Estimated monthly operating expenses

- **Added recurring cost: $0.**
- Data APIs: free public FDA/NLM services; no API keys/subscriptions/paid tiers.
- Compute: GitHub Actions public repository free minutes (run ~24 s including tests/benchmark/deploy).
- Hosting: GitHub Pages static public repo hosting, free.
- Storage: only compact JSON (~2 MB) in git; no paid database/object storage; no AI/LLM tokens; no ads.
- Cloudflare/Supabase/Resend paid infrastructure is **not** used by this POC and no new billing/upgrade is enabled.
- Future scale-up caps/timeouts are environment-controlled; owner approval required before increasing sample size or adding infrastructure.

## 11. Security and privacy assessment

- Static site, no backend, no auth integration in POC; strict Content-Security-Policy meta allowing only `'self'` (no inline scripts, no third-party scripts, no external connections); all links `rel="noopener noreferrer"`.
- No analytics, ads, trackers, AI calls, third-party fonts or third-party requests; live harness confirmed all page requests stay on the GitHub Pages origin.
- User-entered queries/search history are never stored or transmitted; no PII, case numbers, or evidence photos are collected. UI explicitly warns not to enter them.
- DOM rendering uses `textContent`/DOM nodes for dataset fields, reducing XSS risk; dataset validated before publishing.
- No camera access; `getUserMedia` is never called; no camera button in initial release; OCR investigated for future explicit-action local processing only.
- Optional offline text index uses browser Cache Storage only after explicit user action; removal control clears cache and marker; service worker caches shell assets only and explicitly skips `/data/`.
- Copy/report text clearly identifies “POTENTIAL REFERENCE MATCH”, not confirmed chemical identification, and includes lab/legal caveats.
- Residual risks: public data can contain labeler errors; static hosting has no server-side rate limiting (no user data/backend to abuse); source links go to third-party government sites; license review pending for photos and production hardening.

## 12. iPhone and Android compatibility results

Tested via Playwright device emulation (no physical devices available in this environment):

- **Pixel 7 Chromium emulation:** local UI 84-check suite pass across flows; live POC 36-check suite pass light/dark; no horizontal overflow; no page errors.
- **iPhone 13 WebKit emulation:** same local/live suites pass; touch/readable layout, light/dark modes, native-like form controls, no overflow.
- **Desktop Chromium 1280×900:** local UI pass; responsive desktop layout with two-column imprint fields/additional filters and desktop action row.
- **Offline/PWA (Chromium persistent context):** service worker shell registration/control; explicit offline text index download; offline reload/search from cache; offline data removal; non-automatic persistence verified.
- **Not physically tested:** real iPhone Safari, installed iPhone Home Screen PWA, physical Android Chrome, installed Android PWA, real iOS/Android keyboards and VoiceOver/TalkBack. These remain required physical-device validation before owner approval/integration; emulation results should not be represented as physical-device sign-off.

## 13. Known limitations

- Representative POC sample (343 records) — not complete national solid oral corpus; scaling requires expanded cloud batching and validation/owner approval.
- Reference photographs/logos are **not redistributed**; media coverage is label-level metadata only; legal/licensing review needed.
- Federal DEA schedule coverage from NDC is partial and labeler-reported; not independently verified for every NDC. Kansas controlled classification is 0% independently verified.
- SPL imprint strings are semicolon-delimited and do not reliably identify obverse vs reverse side; POC preserves parts and supports two-side/reversed searches without fabricating side assignment.
- Strict target-NDC top-1 was 90.5% due genuinely shared/short imprints; top-five recall was 99.5% (one single-character `T` target outside top 5). Exact-match designation accuracy was 100%, false-positive exact matches 0.
- Benchmark is automated source validation, not independent human clinical/pharmacy review.
- DailyMed 404 archived labels (5 in sync) leave some records without SPL physical characteristics; those records remain flagged and searchable by NDC/name where data exists.
- Camera OCR not included in initial POC; manual entry required.
- No physical iPhone/Android devices were available for testing.

## 14. Repository and branch information

- POC repository: `https://github.com/idlerope641/cophub-pill-identifier-poc` — branch `main` (isolated public repo).
- POC implementation commits: `83e0f2c` scaffold + pipeline; `73990ed` verified benchmark/UI fixes; `436210b` canonical source verification + dialog attribution; data commits `d61bf6c`, `6979036`, `a8a233a`; final docs commit follows this report.
- Existing CopHub repo `https://github.com/idlerope641/KSA-Lookup`, branch `statewide-expansion` remains at `09821d1` (unchanged by this task).
- Workflows: `pharma-sync.yml` (daily cloud sync + benchmark + deploy), `pages.yml` (push deploy for site changes).
- Rollback: git revert data commit or reset to prior commit and redeploy Pages; previous validated data remains in git history/historical partition. No production database or cloud resources involved.

## 15. Standalone proof-of-concept URL

**<https://idlerope641.github.io/cophub-pill-identifier-poc/>**

Live checks passed (36/36) on Chromium Pixel 7 emulation and WebKit iPhone 13 emulation, light/dark, including exact/approximate search, details, source links, copy status, filters, warnings, and no third-party requests. Screenshots are in `%TEMP%\opencode\selftest\pill-poc\` (`pixel-search-light/dark.png`, `desktop-search-light.png`, `pixel-exact-results.png`, `pixel-detail.png`, `live-*`).

## 16. Proposed CopHub integration plan (not yet implemented; requires owner approval)

1. **Data publication:** publish compact `search-index.json` + `current/historical/meta` to existing CopHub Cloudflare R2/Pages infrastructure only after owner approval; keep cloud sync job isolated with validation/rollback; add independent Kansas schedule source and photo-rights review.
2. **UI entry point:** add **Pill Identifier** as a Quick Tools card in CopHub Lookup (matching the provided mockup) with existing shield/branding/navigation; **do not add another bottom navigation tab**. Open as an in-app screen consistent with existing light/dark tokens and typography.
3. **Reuse:** integrate deterministic `site/search.mjs` in the existing app/worker as a local search module; lazy-load compact index online from R2/Pages; optional explicit offline text download via existing storage controls; never auto-download full DB or photos; limit cache/storage.
4. **Preserve existing CopHub:** no changes to auth, accounts, admin, invitations, calling/callback/notifications, existing tools, database records, navigation, PWA install behavior, Free/Pro, or local data. Add regression suite covering existing flows plus new Pill Identifier.
5. **Safeguards:** keep all warnings in search/results/detail/copied text; no PII/case/evidence collection; no camera unless future explicit-action local OCR release; photos only if redistribution rights confirmed.
6. **Validation/approval gates:** owner approval, legal/licensing review (photos/terms), expanded corpus validation, independent human pharmacy/clinical review, physical iPhone/Android/PWA testing, storage/performance audit, then isolated CopHub beta deployment followed by explicit production approval. Production remains untouched until then.
