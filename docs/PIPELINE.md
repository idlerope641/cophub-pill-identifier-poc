# Pill Identifier POC — Cloud Processing Pipeline

## Data flow

```text
GitHub Actions daily / manual dispatch
  └─ scripts/sync-pills.mjs (ubuntu-latest, free public repo runner)
       ├─ openFDA NDC API: targeted queries across Rx/OTC/controlled/historical,
       │  TABLET/CAPSULE/LOZENGE forms
       ├─ select deterministic stratified sample (env-capped: max products/setids)
       ├─ DailyMed SPL XML per SET ID (concurrency 6, retries, timeouts)
       │    └─ write raw XML to runner temp dir → parse → delete immediately
       ├─ merge openFDA + SPL physical characteristics by NDC
       ├─ preserve conflicts and flags; retain historical partition and
       │  prior physical appearances; preserve firstSeenAt
       ├─ validate dataset (fail closed, previous files untouched)
       ├─ atomic temp-file rename → site/data/*.json
       ├─ scripts/validate-data.mjs
       ├─ scripts/test-search.mjs + scripts/test-validate.mjs
       ├─ scripts/benchmark.mjs --verify-source (>=200 records, fresh source checks)
       ├─ commit compact data + benchmark report to main (versioned in git)
       └─ deploy static site artifact → GitHub Pages
```

A separate `pages.yml` workflow deploys site-only changes on push to `main`. Pull requests/other branches do not deploy.

## Cost and safety controls

- No Cloudflare API token, Supabase service key, Resend key, paid API key or billing upgrade is configured in this repository/workflow.
- Workflow has a 35-minute timeout, fixed sample caps (`PILL_MAX_PRODUCTS=450`, `PILL_MAX_SETIDS=300`, concurrency 6), and only `GITHUB_TOKEN` permissions `contents: write`, `pages: write`, `id-token: write`.
- No full DailyMed archives or full NDC database files are downloaded; full archives remain a future scale-up option only after owner approval and cloud capacity measurement.
- No raw pharmaceutical archive is committed or kept in persistent storage; only normalized JSON fields needed for identification and reference are committed.
- Failure handling: validation throws before any data file replacement; temp files are deleted in `finally`; previous validated data remains deployed and in git history.
- Rollback: `git revert` the data commit or reset to any prior git commit and run `pages.yml`/`pharma-sync.yml`; historical/current JSON are separate partitions so old records stay auditable.

## Administrative monitoring

- GitHub Actions step summary reports sync date, record counts, coverage percentages, conflict counts, index sizes, cloud duration/requests/bytes, raw file deletion counts, benchmark metrics, fresh-source verification, and estimated monthly cost ($0).
- `site/data/meta.json` contains version/date/coverage/cloud/failure metadata consumed by the POC's data-freshness panel.
- `docs/benchmark-report.json` retains full benchmark strata, metrics, fresh verification results, and failures.
- No user-level search analytics or search histories exist by design.

## Optional scale-up path (not enabled)

1. Expand sample caps in workflow after confirming runner runtime/bandwidth and owner approval.
2. Evaluate DailyMed daily incremental archive processing in a dedicated cloud workflow if API-per-label retrieval becomes rate/time-prohibitive; keep raw archives temporary only.
3. Move accepted data to existing CopHub R2/Cloudflare infrastructure only after integration approval and legal/licensing review.
4. Add independent Kansas schedule ingestion and verified photography only with approved redistribution rights.
