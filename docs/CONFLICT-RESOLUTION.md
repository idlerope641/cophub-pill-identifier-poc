# Source Conflict Resolution Audit

Generated: 2027-01-01T18:57:48.850Z

## Summary

- **Legacy baseline (original 343-record sample):** 53 records with 55 flagged conflicts.
- Resolved with explicit evidence rules: **1 / 53** records.
- Still unresolved: **0**.
- Not re-flagged in the current source join (source label unavailable/not fetched or no comparison): **52**.
- Not present in current published snapshot: **0**.

- **Full dataset:** 48514 records; unresolved source conflicts: **3** across **3** records; resolved naming/formatting/completeness variances: **230** across **228** records.
- Resolved variance fields: `{"brandName":142,"strength":88}`
- Unresolved conflict fields: `{"strength":3}`

## Resolution rules (explicit, reversible, both values retained)

| Field | Evidence rule | Outcome |
|---|---|---|
| Brand name | DailyMed SPL product name is a shorter/variant word-subset of the full openFDA NDC listing brand name (e.g. Focalin XR vs Focalin, SEROQUEL XR vs SEROQUEL, TYLENOL Extra Strength vs TYLENOL) | Resolved as naming variant; openFDA NDC listing name is primary, both values retained in source variances. Non-subset differences remain unresolved. |
| Generic name | Same word-subset naming-variant test | Resolved as naming variant; openFDA primary. Other differences remain unresolved. |
| Dosage form | One normalized form description contains the other or differs only by qualifier/granularity | Resolved to openFDA listing form; both retained. Other differences remain unresolved. |
| Strength / ingredients | (a) numeric formatting only (.25 vs 0.25); implied denominator units (mg/4.2 vs mg/4.2g); or (b) DailyMed SPL product entry lists a subset of a multi-ingredient openFDA combination listing | Resolved with the openFDA complete canonical strength as primary; both retained. True ingredient/strength differences are NOT resolved and remain flagged. |
| Physical appearance change between syncs | Prior verified appearance preserved as a separate historical/superseded record | Retained as historical; current record flagged with the change. |

## Legacy 53-record baseline results

| NDC ID | Baseline fields | Result | Resolution |
|---|---|---|---|
| `ndc:0115-9927` | brandName | not re-flagged in current source join | — |
| `ndc:0115-9928` | brandName | not re-flagged in current source join | — |
| `ndc:0228-2027` | strength | not re-flagged in current source join | — |
| `ndc:0406-1840` | brandName | not re-flagged in current source join | — |
| `ndc:0406-8962` | brandName | not re-flagged in current source join | — |
| `ndc:11822-2350` | brandName | not re-flagged in current source join | — |
| `ndc:23155-538` | strength | not re-flagged in current source join | — |
| `ndc:24385-036` | brandName | not re-flagged in current source join | — |
| `ndc:24385-485` | brandName | not re-flagged in current source join | — |
| `ndc:24979-002` | brandName | not re-flagged in current source join | — |
| `ndc:41163-956` | brandName | not re-flagged in current source join | — |
| `ndc:50090-6664` | strength | not re-flagged in current source join | — |
| `ndc:50228-367` | strength | not re-flagged in current source join | — |
| `ndc:50580-451` | brandName | not re-flagged in current source join | — |
| `ndc:51824-099` | brandName | not re-flagged in current source join | — |
| `ndc:54123-914` | strength | not re-flagged in current source join | — |
| `ndc:54123-929` | strength | not re-flagged in current source join | — |
| `ndc:54123-957` | strength | not re-flagged in current source join | — |
| `ndc:55910-692` | brandName | not re-flagged in current source join | — |
| `ndc:58118-0832` | strength | not re-flagged in current source join | — |
| `ndc:58118-0904` | strength | not re-flagged in current source join | — |
| `ndc:61269-270` | brandName | not re-flagged in current source join | — |
| `ndc:62559-531` | brandName | not re-flagged in current source join | — |
| `ndc:62559-532` | brandName | not re-flagged in current source join | — |
| `ndc:63941-107` | brandName | resolved with explicit evidence rule | openfda_primary_brand_name |
| `ndc:67296-1485` | strength | not re-flagged in current source join | — |
| `ndc:69729-836` | brandName | not re-flagged in current source join | — |
| `ndc:70000-0516` | brandName | not re-flagged in current source join | — |
| `ndc:71872-7033` | strength | not re-flagged in current source join | — |
| `ndc:78732-010` | brandName, strength | not re-flagged in current source join | — |
| `ndc:78732-100` | brandName, strength | not re-flagged in current source join | — |
| `ndc:83324-195` | brandName | not re-flagged in current source join | — |
| `ndc:84126-320` | brandName | not re-flagged in current source join | — |
| `ndc:85816-1004` | strength | not re-flagged in current source join | — |
| `ndc:85816-1005` | strength | not re-flagged in current source join | — |
| `ndc:85828-404` | brandName | not re-flagged in current source join | — |
| `ndc:0078-0430` | brandName | not re-flagged in current source join | — |
| `ndc:0078-0431` | brandName | not re-flagged in current source join | — |
| `ndc:0078-0432` | brandName | not re-flagged in current source join | — |
| `ndc:0078-0433` | brandName | not re-flagged in current source join | — |
| `ndc:0078-0434` | brandName | not re-flagged in current source join | — |
| `ndc:0078-0493` | brandName | not re-flagged in current source join | — |
| `ndc:0078-0608` | brandName | not re-flagged in current source join | — |
| `ndc:0078-0609` | brandName | not re-flagged in current source join | — |
| `ndc:0310-0282` | brandName | not re-flagged in current source join | — |
| `ndc:58657-403` | strength | not re-flagged in current source join | — |
| `ndc:58657-416` | strength | not re-flagged in current source join | — |
| `ndc:58657-418` | strength | not re-flagged in current source join | — |
| `ndc:59726-494` | brandName | not re-flagged in current source join | — |
| `ndc:59726-773` | brandName | not re-flagged in current source join | — |
| `ndc:63868-210` | brandName | not re-flagged in current source join | — |
| `ndc:68016-587` | brandName | not re-flagged in current source join | — |
| `ndc:68016-674` | brandName | not re-flagged in current source join | — |

## Remaining unresolved source conflicts (full dataset)

| Record | Field | openFDA | DailyMed | Note |
|---|---|---|---|---|
| `ndc:51662-1666` | strength | ACETAMINOPHEN .5 g/g | ACETAMINOPHEN 0.5 g/1 | OpenFDA NDC and DailyMed SPL active ingredient/strength values differ; unresolved and both retained. |
| `ndc:68703-354` | strength | ARTEMISIA MARITIMA FLOWER 30 [hp_C]/1801 + CAMELLIA SINENSIS FLOWER 30 [hp_C]/1801 + MATRICARIA RECUTITA 30 [hp_C]/1801 + VIOLA TRICOLOR 30 [hp_C]/1801 + ANACARDIUM OCCIDENTALE FRUIT 30 [hp_C]/1801 | ARTEMISIA MARITIMA FLOWER 30 [hp_C]/180 + CAMELLIA SINENSIS FLOWER 30 [hp_C]/180 + MATRICARIA RECUTITA 30 [hp_C]/180 + VIOLA TRICOLOR 30 [hp_C]/180 + ANACARDIUM OCCIDENTALE FRUIT 30 [hp_C]/180 | OpenFDA NDC and DailyMed SPL active ingredient/strength values differ; unresolved and both retained. |
| `ndc:82969-6108` | strength | SELENIUM 8 [hp_X]/g + CHASTE TREE FRUIT 4 [hp_X]/g + TURNERA DIFFUSA LEAFY TWIG 6 [hp_X]/g + PHOSPHORIC ACID 7 [hp_X]/g + AMERICAN GINSENG 2 [hp_X]/g + SCUTELLARIA LATERIFLORA WHOLE 2 [hp_X]/g + SAW PALMETTO 2 [hp_X]/g + DIEFFENBACHIA SEGUINE WHOLE 1 [hp_X]/g + YOHIMBINE 3 [hp_X]/g | SELENIUM 8 [hp_X]/1 + CHASTE TREE FRUIT 4 [hp_X]/1 + TURNERA DIFFUSA LEAFY TWIG 6 [hp_X]/1 + PHOSPHORIC ACID 7 [hp_X]/1 + AMERICAN GINSENG 2 [hp_X]/1 + SCUTELLARIA LATERIFLORA WHOLE 2 [hp_X]/1 + SAW PALMETTO 2 [hp_X]/1 + DIEFFENBACHIA SEGUINE WHOLE 1 [hp_X]/1 + YOHIMBINE 3 [hp_X]/1 | OpenFDA NDC and DailyMed SPL active ingredient/strength values differ; unresolved and both retained. |

## Notes

- Rules only resolve demonstrable naming, formatting, completeness or unit-notation variance; factual disagreements are preserved as unresolved conflicts.
- The openFDA NDC listing is treated as the primary structured listing identity field source; DailyMed SPL is the source for physical characteristics and label appearance metadata. Both original values are shown in record details.
- This audit is deterministic and can be re-run with `node scripts/audit-conflicts.mjs`.
