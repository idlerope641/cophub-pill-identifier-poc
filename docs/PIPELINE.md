# Pill Identifier POC — Incremental Full-Corpus Cloud Pipeline

## Overview

The pipeline runs entirely in GitHub Actions on a temporary Ubuntu runner. It never downloads pharmaceutical archives to the owner's devices and never commits raw SPL XML or the openFDA export archive. Only compact normalized JSON and a resumable normalized SPL cache are committed.

```text
GitHub Actions (schedule 09:17 UTC daily or workflow_dispatch with inputs)
  └─ scripts/sync-corpus.mjs  (runner temp dir only)
       1. Download openFDA NDC export (~28 MB zip) into runner temp; unzip; parse all records; delete zip/dir.
       2. Select eligible population: finished HUMAN PRESCRIPTION/OTC products with solid oral dosage form
          (TABLET/CAPSULE/LOZENGE/PILL variants) and oral/sublingual/buccal/oropharyngeal route.
          Deduplicate duplicate product-NDC listings deterministically (one NDC listing = one product record).
       3. Load resumable normalized SPL cache (pipeline/state/spl-cache.json.gz).
          Determine missing/stale/failed-retry SET IDs. Fetch up to PILL_FETCH_LIMIT labels
          (0 = all due) at concurrency 8. For each SET ID:
            - write raw XML to runner temp dir, parse SPLIMPRINT/COLOR/SHAPE/SIZE/SCORE + label
              physical metadata, keep only normalized summary, delete raw XML immediately.
            - retry 404/429/5xx with backoff; persist cache checkpoint every 200 labels.
            - record failure with exponential backoff (1–30 days) so archived labels do not
              permanently block progress; a later successful retry replaces the failure.
       4. Fetch official controlled-substance sources:
            - eCFR 21 CFR Part 1308 XML (current issue date from eCFR titles API)
            - Kansas Revisor statutes K.S.A. 65-4105, 65-4107, 65-4109, 65-4111, 65-4113
          Parse normalized terms and explicit official class/isomer/combination rules.
       5. Build records: openFDA identity is primary; DailyMed SPL physical characteristics joined
          by SET ID + NDC. Resolve naming/formatting/completeness variances with explicit rules,
          preserve unresolved conflicts, retain previous history and physical-appearance changes.
       6. Classify active ingredients independently against the federal and Kansas sources,
          separately from labeler-reported openFDA DEA schedule; flag discrepancies.
       7. Validate full records (fail closed, previous files untouched) + codec round-trip.
       8. Encode compact dictionary-coded JSON: search-index.json, current.json, historical.json,
          meta.json; atomic temp-file rename.
       9. Tests: search engine, sync validation, controlled-substance rules, benchmark (>=1,000
          records with untouched holdout + fresh official-source verification when enabled).
      10. Commit normalized data/cache/benchmark to the working branch; deploy static site to
          GitHub Pages only from main.
```

## Incremental and resumable behavior

- **Resumable cache:** `pipeline/state/spl-cache.json.gz` holds one normalized summary per fetched SET ID (products, physical fields, label media refs, effective date, failures). It is committed after each successful batch and on failure (`if: failure()` checkpoint commit step), so a timed-out or interrupted run resumes where it stopped.
- **Batches for free allowances:** `workflow_dispatch` input `fetch_limit` caps labels per run (default 4,000; 0 = all due). Initial bootstrap can be split across runs; later daily runs only fetch new SET IDs and refresh labels older than `PILL_REFRESH_DAYS` (default 30) within the cap. The cache has a bounded retry backoff for archived/unavailable labels.
- **Freshness:** each record carries `firstSeenAt` and `lastVerifiedAt`; `meta.cloud` reports `fetchComplete`, `pendingLabelSetIds`, `setidsMissingBefore/After`, `refreshBacklogAfter`.
- **Failure safety:** validation and codec round-trip occur before any published file is replaced; temp files are written next to targets and renamed atomically; raw files are deleted in per-label `finally` blocks and runner temp directory cleanup. Forced validation failure leaves all published file hashes unchanged.
- **History:** previous current records absent from the latest openFDA snapshot move to `historical.json` with a reason; prior historical records and superseded physical appearances are retained. Generated historical rows supersede stale prior copies by ID.

## Official sources & independent classification

| Source | Purpose | Cadence fetched |
|---|---|---|
| FDA openFDA NDC export (`download.json` partition, CC0) | Complete eligible NDC identity/ingredient/strength/form/route/marketing dates/RxCUI/SPL SET ID/labeler-reported DEA schedule | Each sync |
| NLM DailyMed SPL XML per SET ID | `SPLIMPRINT`, `SPLCOLOR`, `SPLSHAPE`, `SPLSIZE`, `SPLSCORE`; effective date; label media metadata | New + stale (30-day default rolling refresh) |
| eCFR 21 CFR Part 1308 XML | Independent federal controlled-substance schedule match | Each sync |
| Kansas Office of Revisor of Statutes K.S.A. 65-4105–65-4113 | Independent Kansas schedule match (including state-specific precursor provisions) | Each sync |
| NLM RxNav/RxNorm | RxCUI stored/linked; no bulk RxNorm ingestion | Not fetched |

Classification rules are in `scripts/lib/controlled.mjs`; source checksums, issue dates and term counts are stored in `docs/controlled-sources.json`. Details and current counts are in `docs/CONTROLLED-SUBSTANCES.md` and `docs/ACCURACY-REPORT.md`.

## Compact dataset encoding

Full-corpus verbose records would be roughly 100+ MB. `site/codec.mjs` uses a shared string dictionary plus row arrays for `site/data/search-index.json` (and compact `current.json`/`historical.json`). The browser decodes rows in memory on the first search; derived URLs, status masks and flags are reconstructed. The optional offline download stores this compact text index only (never photographs or raw labels). No server or per-user storage is involved.

## Cost, privacy and operational controls

- No paid APIs, subscriptions, ads, AI tokens or new infrastructure; only public GitHub Actions free allowance, GitHub Pages and free government public endpoints. Estimated added monthly recurring cost: **$0**.
- No Cloudflare/Supabase/Resend secrets or CopHub production/beta resources are used.
- No search history, analytics, PII, case numbers or evidence photos exist in the dataset or app; all browser search is local; CSP restricts scripts/connections to same origin.
- Workflow permissions are limited to `contents: write`, `pages: write`, `id-token: write`; job timeout 50 minutes; raw archives are not committed.

## Observed final run (2027-01-01)

- **Population enumerated:** 139,148 openFDA NDC records → 48,641 finished human oral solid listings → 48,513 unique product NDCs (128 duplicate NDC listings deduped) → 48,143 with SPL SET IDs → 33,672 unique required SET IDs.
- **Final dataset:** 48,514 records (48,339 current, 175 historical), 48,103 searchable pill records, 13,522 unique imprints, 18,606 unique physical appearances, 0 duplicate NDCs.
- **SPL resolution:** 33,645 / 33,672 required labels resolved (99.92%); 26 archived HTTP 404 labels and 1 empty label remain unavailable (41 affected records). `cloud.fetchComplete = true`, `pendingLabelSetIds = 0`.
- **Final cache-complete main sync (`53192307168`):** 12.9 s, 2 openFDA requests, 28.2 MB openFDA export, 0 DailyMed requests, cache 3.78 MB gzip, peak RSS ~1.1 GB, `rawFilesWritten = rawFilesDeleted = 0`; main workflow tests + Pages deploy succeeded (~50 s total sync job, 8 s deploy).
- **Cold bootstrap:** early single-run attempts hit Node's default heap limit at ~14k labels; auto/manual checkpoints preserved progress. The remaining work was fetched by the manual six-shard workflow `bootstrap-shards.yml` (17,080 SET IDs, ~2.28 GB XML, max shard 194 s, six parallel free runners) plus a 174-label transient-retry pass (~22 MB). All raw XML was written to runner temp storage and deleted immediately; cumulative bootstrap XML was ~4.2 GB (including interrupted runs), never committed or downloaded to personal devices.
- **Published sizes:** search index 20,720,169 B raw / 3,971,244 B gzip; compact current+historical partitions 20,733,797 B raw; app shell 111,363 B raw / 30,515 B gzip; offline index exact size 20,720,169 bytes.
- **Benchmark:** 1,200 records (600 untouched holdout), 100% exact-match designation accuracy (958/958, holdout 479/479), 0 false-positive exact matches, unique-exact top-1 100% (125/125), strict target top-1 28.0% / top-5 62.75% on a stress-enriched benchmark dominated by legally shared imprints; see `docs/ACCURACY-REPORT.md`.
- **Cost:** $0 added monthly recurring cost.

## Notes on the first bootstrap

The single-job workflow ran beyond Node's default heap because 8 concurrent full-label SPL parses generated heavy transient garbage while the raw openFDA array was retained. The final implementation frees the raw openFDA array before parsing, uses bounded concurrency, and runs long bootstraps as independent shards (`bootstrap-shards.yml`) whose normalized caches are merged by `scripts/merge-shards.mjs`; every shard artifact contains only normalized JSON cache, never raw XML. Daily incremental runs do not need the shard workflow.

## Rollback

1. Revert the data commit(s) in git (`git revert <data-commit>`) or reset `main` to a prior validated commit and push; `pages.yml` redeploys `site/` on `site/**` changes. Or run `pharma-sync.yml` manually on `main` (quick rebuild from cache).
2. If a bad label refresh is suspected, restore the prior `pipeline/state/spl-cache.json.gz` + data commit pair; both are versioned together in git.
3. Do not delete `current.json`/`historical.json` manually; rerun validation/tests after any rollback.
