# CopHub Pill Identifier — Standalone Proof of Concept

**Live standalone POC:** <https://idlerope641.github.io/cophub-pill-identifier-poc/>

Independent, deterministic pharmaceutical pill reference prototype inspired by the discontinued NIH Pillbox. **Not a forensic identification system.** Not yet integrated into CopHub production; existing CopHub production/beta was not modified.

- Final feasibility & POC report: [`docs/PILOT-REPORT.md`](docs/PILOT-REPORT.md)
- Feasibility audit: [`docs/FEASIBILITY-AUDIT.md`](docs/FEASIBILITY-AUDIT.md)
- Coverage/benchmark report: [`docs/ACCURACY-REPORT.md`](docs/ACCURACY-REPORT.md) / [`docs/benchmark-report.json`](docs/benchmark-report.json)
- Cloud pipeline: [`docs/PIPELINE.md`](docs/PIPELINE.md) / `.github/workflows/pharma-sync.yml`
- Deterministic search: `site/search.mjs`
- Tests: `npm test` (synthetic engine tests + dataset smoke), `npm run test:validate` (sync validation/rollback safety), `npm run validate` (after cloud sync), `npm run benchmark`

Current representative POC dataset: 343 records (264 current, 79 historical), 330 searchable pill records, 304 unique imprints; 93.6% imprint coverage, 96.2% color/shape/size coverage. Estimated added recurring cost: $0.

Reference photographs are not redistributed in this POC (licensing unresolved); placeholders and official DailyMed links are shown. Kansas controlled-substance classification is explicitly not independently verified.

## Data sources

- FDA openFDA NDC Directory API — public domain CC0 (excluding GMDN content)
- NLM DailyMed SPL XML web services — NLM attribution/no-endorsement terms apply
- DEA 21 CFR Part 1308 linked for controlled-substance verification; openFDA `dea_schedule` is labeler-reported and not independently verified for every record
- Kansas controlled-substance classification is not independently verified in this POC

## Cost and privacy

Target added recurring cost: **$0**. No ads, no AI inference, no paid APIs/subscriptions, no third-party analytics. Searches run locally in the browser; no search history, PII, case numbers or evidence photographs are collected. The optional offline text index is downloaded only after explicit user action and can be removed in-app.

## Cloud sync

`.github/workflows/pharma-sync.yml` runs daily and on manual dispatch. It fetches a targeted representative sample via free public APIs inside GitHub Actions, processes raw SPL XML only in the runner temp directory and deletes it immediately, validates the normalized dataset, commits the compact data to `site/data/`, and deploys the static site to GitHub Pages. Failed validation preserves the previous validated dataset.

## Running locally

```bash
npm ci
npm test
# serve site/ with any static server after data exists in site/data/
```

Do not commit full DailyMed archives or raw pharmaceutical archives to this repository.
