# CopHub Pill Identifier â€” Standalone POC

**Live standalone POC:** <https://idlerope641.github.io/cophub-pill-identifier-poc/>

Independent, deterministic pharmaceutical pill reference tool inspired by the discontinued NIH Pillbox. **Not a forensic identification system.** Not integrated into CopHub production or beta; existing CopHub production/beta was not modified.

## Final full-corpus results (2027-01-01)

- **Eligible population:** 48,513 unique finished human oral solid-dose product NDCs from the FDA openFDA NDC export (48,641 listings, 128 duplicate NDC listings deduped; 48,143 with SPL SET IDs; 33,672 required DailyMed SET IDs).
- **Published dataset:** **48,514 records** (48,339 current, 175 historical), **48,103 searchable pill records**, **13,522 unique imprints**, **18,606 unique physical appearances** (deduplicated by physical signature, not package IDs), **0 duplicate NDCs**.
- **Coverage:** imprint **97.6%**; color/shape/size **99.2%**; strength **100%**; scoring **98.6%**; RxCUI **97.3%**; label-level SPL media metadata **99.2%**; verified reference photographs redistributed **0**.
- **Independent classification:** federal verified **4,274** records (4,265 agree with labeler-reported schedule, 9 independently found where labeler omitted, 0 conflicts/unmatched); Kansas verified **4,568** (includes 300 state-only Schedule V pseudoephedrine/ephedrine precursor matches). Labeler-reported fields remain separate and are never presented as independently verified.
- **Conflict resolution:** all legacy 53/55 conflicts resolved with explicit evidence rules; full dataset has 4,408 resolved source variances and 65 remaining unresolved strength/ingredient conflicts (0.13%, both values retained and flagged).
- **Benchmark (1,200 records, 600 untouched holdout):** exact-match designation accuracy **100%** (958/958; holdout 479/479); **0** false-positive exact matches; unique-exact-imprint top-1 **100%** (125/125); strict shared-imprint target top-1 **28.0%** overall / top-5 **62.75%** on a stress-enriched benchmark (average ~35 exact candidates per exact query). Fresh verification: 1,195/1,200 openFDA checks matched (5 source representation/update differences), 1,106 DailyMed record checks verified with **0 field mismatches** (8 unavailable archived labels).
- **Sizes:** search index **20.72 MB raw / 3.97 MB gzip**; app shell 111 KB raw / 30.5 KB gzip; exact offline index size **20,720,169 bytes** shown before opt-in download; removable.
- **Cost:** **$0** added monthly recurring expenses (free public APIs, GitHub Actions free public-repo allowance, GitHub Pages, no paid AI/APIs/ads).
- **Cloud sync:** completed steady-state main sync 12.9 s (28.2 MB openFDA export, cache complete, 0 DailyMed requests; main workflow + Pages deploy verified); cold bootstrap used resumable state + six parallel shards; all raw XML/openFDA archives processed only in runner temp and deleted.

## Documentation

- **[Final comprehensive report](docs/FINAL-REPORT.md)** â€” deliverables, coverage, accuracy, licensing, classifications, costs, cloud/bandwidth, fallback, compatibility, limitations and CopHub integration readiness.
- [Coverage & benchmark report](docs/ACCURACY-REPORT.md) / [raw benchmark JSON](docs/benchmark-report.json)
- [Feasibility audit](docs/FEASIBILITY-AUDIT.md) (Phase 1; updated by final report)
- [Conflict resolution audit](docs/CONFLICT-RESOLUTION.md)
- [Photograph & image licensing investigation](docs/LICENSING-PHOTOS.md)
- [Independent federal & Kansas controlled-substance classification](docs/CONTROLLED-SUBSTANCES.md)
- [Cloud pipeline & operations](docs/PIPELINE.md)
- [Population analysis](docs/corpus-population-analysis.json) / [controlled-source checksums](docs/controlled-sources.json)

## What is implemented

- **Data:** FDA openFDA NDC export (CC0) for identity/ingredients/strength/form/route/marketing dates/RxCUI/SPL SET ID/labeler-reported DEA schedule; targeted NLM DailyMed SPL XML per SET ID for `SPLIMPRINT`, `SPLCOLOR`, `SPLSHAPE`, `SPLSIZE`, `SPLSCORE`, effective date and label media metadata. No full DailyMed archive download; no commercial pill identifier scraping.
- **Cloud sync (`.github/workflows/pharma-sync.yml`):** daily cron 09:17 UTC + manual dispatch; full eligible population enumeration; resumable normalized SPL cache (`pipeline/state/spl-cache.json.gz`) with bounded fetch batches, retry/backoff, mid-run checkpoints; deletes raw XML immediately; fetches eCFR 21 CFR Part 1308 and Kansas statutes; validates/tests/benchmarks; atomically publishes compact dictionary-coded JSON; deploys GitHub Pages from main. `bootstrap-shards.yml` + `scripts/merge-shards.mjs` enabled parallel initial bootstrap.
- **Deterministic search (`site/search.mjs`):** exact imprint (full, side part, token multiset, either side order, reversed), partial approximate, O/0 I/1 B/8 S/5 transcription ambiguity flagged approximate, case/punctuation/spacing-insensitive, name, color, shape, size, scoring, manufacturer, federal schedule, current/historical filters, pagination. Exact vs approximate always separated; unambiguous top exact match is never forced for shared imprints (multiple exact matches surfaced with fallback).
- **UI (`site/`):** CopHub branding/nav/light-dark visual language adapted from supplied mockup; no new bottom navigation tab; placeholder photos with official DailyMed links; independent vs labeler-reported vs Kansas classification, bases and disagreement badges; safeguards and copy reference text; external fallback links for missing/inconclusive results (no query passed); optional explicitly sized offline text index with removal; no PII/case/evidence/history/analytics/camera/third-party requests.
- **Codec (`site/codec.mjs`):** compact dictionary-coded index (~20.7 MB raw for 48.5k records vs >140 MB verbose objects); decoded in browser on first search.

## Tests and commands

```bash
npm ci
npm test                 # deterministic search engine 20 tests + dataset smoke
npm run test:validate    # sync validation, rollback safety, codec round-trip, dataset check
npm run test:controlled  # live official eCFR/Kansas classification rules
npm run validate         # dataset/schema/size/classification invariants
npm run benchmark        # 1,200-record benchmark (set BENCHMARK_VERIFY_SOURCE=0 to skip fresh reads)
npm run sync             # full sync (cloud workflow uses this)
npm run sync:sample      # legacy small sample sync (not used for publishing)
```

Generated fixtures/UI harnesses are local verification tools; final UI/offline results are summarized in `docs/ACCURACY-REPORT.md` and `docs/FINAL-REPORT.md`.

## Important limitations

- Representative full eligible **current openFDA NDC population + ended listings present**, not a complete historical Pillbox archive (openFDA drops older discontinued listings; 175 historical records in this snapshot).
- Reference photographs and logos are **not redistributed**; label-level media metadata coverage does not equal mapped obverse/reverse pill photos. Pillbox photographs are the strongest reuse candidate but rights/provenance are not expressly resolved; see `docs/LICENSING-PHOTOS.md`.
- Independent federal/Kansas classification is automated source matching with explicit rules, not legal advice; conditional combination rules cover common solid-dose narcotics; unusual formulations need human review.
- Benchmark is automated official-source validation, not independent human pharmacy/clinical review. Strict target top-1 is low where imprints are legitimately shared; exact designation accuracy is 100% with 0 false positives.
- Physical iPhone/Android hardware and installed-PWA testing are still required before CopHub integration; emulation/PWA offline tests passed.
- Existing CopHub production/beta untouched; integration requires explicit owner approval (proposed Quick Tools entry, no new bottom tab).

