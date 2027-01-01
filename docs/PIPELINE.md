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

## Rollback

1. Revert the data commit(s) in git (`git revert <data-commit>`) or reset `main` to a prior validated commit and push; `pages.yml` redeploys `site/` on `site/**` changes. Or run `pharma-sync.yml` manually on `main` (quick rebuild from cache).
2. If a bad label refresh is suspected, restore the prior `pipeline/state/spl-cache.json.gz` + data commit pair; both are versioned together in git.
3. Do not delete `current.json`/`historical.json` manually; rerun validation/tests after any rollback.
