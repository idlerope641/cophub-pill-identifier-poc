# Independent Federal & Kansas Controlled-Substance Classification

Date: 2027-01-01
Implementation: `scripts/lib/controlled.mjs` (run each sync + `scripts/test-controlled.mjs`)
Source snapshot and checksums: `docs/controlled-sources.json`

## 1. Official sources parsed

| Jurisdiction | Source | Authority | Snapshot used | Sections/terms extracted |
|---|---|---|---|---:|
| Federal | eCFR API full XML, Title 21 Part 1308 | 21 CFR §§ 1308.11–1308.15 | eCFR issue **2026-12-28** | 5 schedules; **484 normalized terms/aliases** |
| Kansas | Kansas Office of Revisor of Statutes HTML | K.S.A. 65-4105 (Sch I), 65-4107 (II), 65-4109 (III), 65-4111 (IV), 65-4113 (V) | Fetched 2027-01-01 | 5 schedules; **389 normalized terms/aliases** |

- Federal section extracted-term counts: Sch I 261, Sch II 69, Sch III 64, Sch IV 86, Sch V 36.
- Kansas section extracted-term counts: Sch I 149, Sch II 90, Sch III 94, Sch IV 105, Sch V 30.
- The pipeline parses official section tables/paragraphs at sync time, applies deterministic normalization/alias rules, and records source issue date, URLs and SHA-256 checksums in `docs/controlled-sources.json`.
- **This is an automated regulatory-source check, not legal advice or a formal legal opinion.** State and federal law can change; dates, salts/analogues, isomers, exemptions and combination thresholds require human legal review before enforcement reliance.

## 2. Classification results in the full snapshot (48,514 records)

| Measure | Count | Notes |
|---|---:|---|
| Labeler-reported DEA schedule present in openFDA NDC | 4,265 | Kept verbatim as `deaSchedule`; **not** treated as independently verified |
| Independently matched federal schedule (`federalScheduleStatus = verified_match`) | **4,274** | 21 CFR Part 1308 active-ingredient/rule match |
| Federal agreement with labeler-reported schedule | **4,265 / 4,265** | All labeler-reported schedules agree with independent match; 0 conflicts, 0 labeler-reported unmatched |
| Federal independently found where labeler omitted schedule | 9 | CIV/CIII products (e.g., Librax chlordiazepoxide; butalbital combinations) |
| Federal both not listed | 44,239 | Includes OTC, non-controlled Rx, and records whose active ingredients have no rule/name match |
| Retained prior historical record pending reclassification | 1 | Legacy sample record not in current openFDA snapshot; labeled `legacy_prior_record` |
| Independently matched Kansas schedule (`kansasScheduleStatus = verified_match`) | **4,568** | K.S.A. 65-4105–65-4113 match |
| Kansas state-only matches (federal schedule null) | **300** | All Schedule V; ephedrine/pseudoephedrine precursor provisions in K.S.A. 65-4113(d)–(e) |
| Kansas schedule matches differing from independent federal schedule | **0** | Where both jurisdictions match, schedules agree |
| Federal verified but no Kansas match | 6 | Kansas parser/source difference retained honestly (federal only shown) |

The UI shows **Federal schedule — independent (21 CFR 1308)**, **Federal schedule — labeler-reported (FDA NDC)**, agreement status, **Kansas classification — independent (K.S.A.)**, and the match basis on each detail record. Search results show both verified federal and Kansas lines plus a discrepancy badge when labeler and independent federal values differ (none in the current snapshot).

## 3. Deterministic matching and rule set

1. **Name + salt/ester normalization:** active-ingredient names are normalized (case/punctuation/diacritics) and matched against official names; common salt/hydrate/ester suffixes (hydrochloride, sulfate, tartrate, mesylate/dimesylate, dipotassium, undecanoate, cypionate, etc.) are stripped for base-substance matching. Multi-ingredient products match each active ingredient; the most restrictive controlled schedule is used unless a specific combination rule applies.
2. **Official class/isomer rules** (grounded in cited official text):
   - Optical/isomer or ester derivatives: dextroamphetamine (amphetamine optical isomer, 21 CFR 1308.12(d)(1)), dexmethylphenidate (methylphenidate isomer, §1308.12(d)(4)), eszopiclone (zopiclone isomer, §1308.14(c) / 70 FR 16935), armodafinil (modafinil R-isomer, §1308.14(f) / DEA Orange Book), serdexmethylphenidate (already listed §1308.14(f)(12)), testosterone esters (anabolic steroid class).
   - Barbituric acid derivatives: butalbital, butabarbital/secbutabarbital, aprobarbital, butobarbital/butethal, talbutal, thiamylal → **CIII** under 21 CFR 1308.13(c)(3) / K.S.A. 65-4109.
   - Benzhydrocodone (hydrocodone benzoic acid ester prodrug, APADAZ) → **CII** under opiate-derivative rule 21 CFR 1308.12(b)(1) / K.S.A. 65-4107 (FDA NDA 208653 review).
3. **Conditional combination rules** (applied to active strengths parsed from openFDA strength strings):
   - **Dronabinol:** capsule solid-dose products → **CIII** (synthetic dronabinol in sesame oil in an FDA-approved soft gelatin capsule, 21 CFR 1308.13(g)(1) / K.S.A. 65-4109); oral-solution CII rule is not applied to capsules.
   - **Codeine / dihydrocodeine / ethylmorphine / opium with a non-narcotic active ingredient:** CIII when at or below the per-dosage-unit threshold (codeine ≤90 mg, dihydrocodeine ≤90 mg, ethylmorphine ≤15 mg, opium ≤25 mg per unit); CV when at or below the per-100 g/mL concentration threshold (codeine ≤200 mg, dihydrocodeine/ethylmorphine/opium ≤100 mg per 100 g/mL).
   - **Diphenoxylate + atropine:** **CV** when diphenoxylate ≤2.5 mg and atropine ≥25 mcg per dosage unit.
   - **Difenoxin + atropine:** **CIV** when difenoxin ≤1 mg and atropine ≥25 mcg per dosage unit.
4. **Kansas-specific precursor provisions:** K.S.A. 65-4113(d)–(e) explicitly schedule compounds containing any detectable quantity of ephedrine or pseudoephedrine, salts, optical isomers or salts of isomers as **Schedule V**. These yield 300 state-only CV records (e.g., pseudoephedrine OTC products) that are **not** federally scheduled in 21 CFR Part 1308; the UI clearly distinguishes them.

## 4. Validation against labeler-reported data

- All **4,265** labeler-reported FDA NDC schedules agree with the independent federal match (100% agreement on records where the labeler reported a schedule); 0 conflicts and 0 unmatched labeler schedules.
- Nine labeler-missing controlled products were independently identified (see report for examples).
- The 300 Kansas-only precursor matches show why state classification cannot simply copy the federal field.
- Limitations:
  - Matching is by official name/class/rule and may miss unusual salts, analogues, temporary scheduling actions published only in the Federal Register after the eCFR issue date, or products whose strength string is unparseable.
  - Conditional combination thresholds are implemented for common solid-dose narcotic combinations; unusual formulations or concentrations should be reviewed manually.
  - The openFDA `dea_schedule` field remains labeler-reported and may lag or omit a schedule; it is never presented as independently verified.
  - Kansas source pages are fetched dynamically; no guarantee is made that the Revisor site reflects amendments effective after the fetch timestamp.
