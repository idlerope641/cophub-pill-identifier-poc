> **Update:** The subsequent full-corpus expansion, independent federal/Kansas classification, licensing investigation and 1,200-record benchmark are documented in [`FINAL-REPORT.md`](FINAL-REPORT.md) and [`ACCURACY-REPORT.md`](ACCURACY-REPORT.md). This Phase 1 audit remains as the source/feasibility baseline.

# CopHub Pill Identifier — Phase 1 Feasibility Audit

Date: 2027-01-01
Status: Feasibility supported for a standalone proof of concept; production integration requires owner approval and the open items below.

## 1. Executive summary

A deterministic, zero-recurring-cost pill reference tool is technically viable without the discontinued NIH Pillbox code, without paid APIs, and without downloading large archives to personal devices.

The recommended data path is:

1. **FDA openFDA NDC Directory API** (free, CC0 public domain) for medication identity: NDC, brand/generic name, labeler, active ingredients and strength, dosage form, route, prescription/OTC type, marketing category, marketing start/end dates, RxCUI cross-reference, and labeler-reported DEA schedule flags.
2. **NLM DailyMed SPL XML web services** (free, public government data) for the physical identification fields that are absent from openFDA NDC records: `SPLIMPRINT`, `SPLCOLOR`, `SPLSHAPE`, `SPLSIZE`, and `SPLSCORE`.
3. **FDA NDC / DEA official links** for verification of federal controlled-substance status. Federal DEA schedule values present in openFDA NDC are retained as labeler-reported data and are not treated as independent legal verification.
4. **NLM RxNorm / RxNav** as an RxCUI link and optional future cross-check. RxNorm normalized names and RxCUIs are NLM public-domain terminology; full RxNorm releases require a free UMLS license, while the public RxNav API can be used without a paid license subject to NLM terms.
5. **GitHub Actions** cloud processing for scheduled retrieval/validation and **GitHub Pages** static hosting of the standalone POC. Estimated added recurring cost: **$0**.

The POC uses only a small representative sample fetched through the APIs. It does **not** download either Pillbox archives or the multi-gigabyte DailyMed archives to the owner's devices or to the repository.

## 2. Source-by-source findings

### 2.1 NIH Pillbox and `HHS/pillbox-data-process`

- Repository: <https://github.com/HHS/pillbox-data-process>
- The repository is **archived (June 26, 2026)**, read-only, and its README warns that the code is historical, unmaintained, may contain unknown vulnerabilities, and **should not be used in production**.
- It is a Python 2-era data process that downloads DailyMed archives (documented as ~16 GB zipped / 30+ GB free space required) and reworks them into pill-focused output. It is not a modern dependency stack and is not safe to deploy directly.
- Pillbox's own `documentation/DATA.md` documents material data-quality issues:
  - physical-characteristic data are not routinely reviewed by a federal agency;
  - ~17% of records with images had physical-characteristic discrepancies in a July 2013 review sample;
  - duplicate/re-labeled products are common (one ibuprofen imprint was distributed under nearly 80 NDCs);
  - imprints may omit company names, mix descriptive text, change over time, or contain visually ambiguous characters (lower-case L vs 1, O vs 0);
  - color and shape are subjective;
  - scoring can be inconsistent;
  - NULL DEA schedule does not prove a drug is unscheduled.
- Pillbox `ABOUT.md` states that Pillbox data are combined/reformatted FDA and NLM data and are **not verified by FDA or NLM**; manufacturers may alter appearance. The Pillbox developer terms require NLM attribution, prohibit implying NLM endorsement, prohibit falsely representing modified API content as NLM data, and do not establish broad rights to third-party photographs.
- **Assessment:** re-create the concept with modern deterministic code and current APIs; do not deploy Pillbox code or depend on its obsolete data process. Use Pillbox only as a design and historical-data lesson.

### 2.2 DailyMed Structured Product Labeling (SPL)

- DailyMed: <https://dailymed.nlm.nih.gov/>
- DailyMed contains FDA-submitted drug labeling (currently about 159,169 labels at the time of audit). Current labeling is updated continuously; DailyMed publishes daily, weekly, and monthly update archives and full split releases.
- Full archives are very large (individual full-release parts are multi-GB, and the complete archive set spans tens of GB). Daily updates observed during this audit were roughly 100–300 MB per daily zip; monthly updates were ~1.5–2.4 GB. **These full archives are unsuitable for local downloading on personal devices.**
- **However, the targeted DailyMed REST API avoids full archives.** For a known label SET ID, `/dailymed/services/v2/spls/{SETID}.xml` returns one SPL XML document (sample observed ~181 KB), and `/media.json`, `/ndcs.json`, `/packaging.json`, and `/history` provide focused metadata.
- SPL XML contains structured oral-solid physical characteristics used by the POC: `SPLCOLOR`, `SPLSCORE`, `SPLSHAPE`, `SPLSIZE`, and `SPLIMPRINT` inside the product `subjectOf/characteristic` block. It also contains labeler/generic names, active ingredients, strength, dose form, package NDC, and label effective date.
- SPL imprint values are semicolon-delimited strings (e.g. `ZESTRIL;130` or `ZESTRIL;2;1;2;135`) and do not reliably state which portion appears on the obverse versus reverse face. The POC preserves the raw imprint and semicolon-delimited parts and does not fabricate a side assignment.
- Some oral-solid labels contain `observationMedia` image references and a DailyMed media list (e.g. obverse/reverse/ml scale image files). Label-level media coverage can be measured; mapping every image to a specific NDC/strength and confirming redistribution permission requires further work.
- **Licensing / redistribution:** NLM's web policy says works produced by the U.S. government are not subject to U.S. copyright and may be freely reproduced with NLM attribution, but NLM sites can include third-party contributed or licensed content (including photographs/illustrations) that may be copyrighted; NLM cannot guarantee copyright status of every item. NLM data terms require “Courtesy of the U.S. National Library of Medicine”, no implied endorsement, and a clear note if republished data are not the most current. SPLImage submissions are submitted by labelers/firms. Therefore:
  - Structured labeling data used by the POC is treated as NLM public government data with attribution and no-endorsement notice.
  - **Labeler-submitted photographs are not rehosted in the POC** until ownership/redistribution terms are confirmed. The POC displays a placeholder and links to the official DailyMed source. This is the conservative, legally safer choice.
- **Update cadence:** DailyMed adds/changes labels continuously; updates and downloads are published daily/weekly/monthly, and API metadata shows a `db_published_date` and per-label `published_date`/SPL version.

### 2.3 FDA openFDA NDC Directory API / FDA NDC Directory

- FDA NDC Directory: <https://www.fda.gov/drugs/drug-approvals-and-databases/national-drug-code-directory>
- openFDA NDC API: <https://api.fda.gov/drug/ndc.json> and documentation at <https://open.fda.gov/apis/drug/ndc/>.
- The NDC Directory contains active/certified finished and unfinished drugs submitted in SPL electronic listing files by labelers. FDA notes inclusion does not mean FDA verified the content or approved the product; labeler is responsible for submitted data. Marketing start/end dates allow identification of current vs discontinued listings.
- Observed fields include `product_ndc`, `brand_name`, `generic_name`, `labeler_name`, `active_ingredients` (name and strength), `dosage_form`, `route`, `product_type`, `marketing_category`, `marketing_start_date`, `marketing_end_date`, `dea_schedule`, `packaging`, `openfda.rxcui`, `openfda.spl_set_id`, `openfda.manufacturer_name`, `openfda.unii`, and `spl_id`.
- **openFDA NDC does not contain pill imprint/color/shape/size/scoring** in the observed records; those must come from DailyMed SPL physical characteristics (or another licensed source). This is why the POC joins both sources by NDC + SPL SET ID.
- **Update cadence:** FDA states the NDC Directory is updated daily. openFDA metadata showed `last_updated: 2026-12-31` during this audit.
- **Licensing:** openFDA license page states that, unless otherwise noted, openFDA content/data/documentation is public domain under **CC0 1.0 Universal**, with an exception for GMDN content (not needed for this POC). Attribution/no-endorsement good practice remains. No paid API key or paid plan is required.

### 2.4 RxNorm / RxNav

- RxNorm/RxNav: <https://lhncbc.nlm.nih.gov/RxNav/> and <https://www.nlm.nih.gov/research/umls/rxnorm/docs/termsofservice.html>.
- RxNorm normalized names and RxCUIs created by NLM are in the **public domain** and may be freely distributed/copied with NLM acknowledgement; the application should include NLM's requested statement that NLM is not responsible for the product and does not endorse it.
- Full RxNorm monthly/weekly releases require a **free UMLS license** and contain some proprietary source vocabularies with separate restrictions. The public RxNav API documentation states no license is needed for the API with one exception (RxClass use restrictions can apply), and API use is subject to NLM terms.
- **Update cadence:** RxNorm releases are monthly (with weekly updates available); RxNav API reflects the current RxNorm dataset.
- **POC scope:** openFDA already supplies `rxcui` for many NDC products; the POC stores RxCUI and links to RxNav, avoiding a full RxNorm download or a bulk ingestion dependency. RxNorm can later be used for independent drug-name normalization/cross-checks without paid API costs.

### 2.5 Official DEA controlled substance scheduling and Kansas classification

- DEA Diversion Control Division schedules page: <https://www.deadiversion.usdoj.gov/schedules/schedules.html>.
- DEA points to **21 CFR §§ 1308.11–1308.15** for the current complete controlled substance schedules, plus Federal Register scheduling actions. The DEA list describes parent chemicals and is not comprehensive; analogues/salts may be controlled. DEA publishes an annual/periodic “Lists of Scheduling Actions, Controlled Substances, Regulated Chemicals” PDF.
- openFDA NDC `dea_schedule` is labeler-reported and can be missing/inconsistent; the POC displays it when present with explicit caveats and links to 21 CFR Part 1308. **It is not independently verified for every NDC.**
- **Kansas classification:** not included in federal NDC data. Kansas controlled-substance statutes/regulations (K.S.A. 65-4101 et seq., K.A.R. 28-4) would need independent monitoring/verification. The POC stores `null` and explicitly labels Kansas classification **“Not independently verified”**; it never invents a state schedule.

## 3. Photograph and logo licensing findings

| Source | What exists | Redistribution assessment | POC decision |
|---|---|---|---|
| DailyMed labeler-submitted SPL images | Obverse/reverse/ml-scale JPEGs submitted by labelers; SPLImage spec says images must include both views and scale | NLM hosts them, but NLM copyright policy notes third-party contributed/licensed content may be copyrighted and NLM cannot guarantee copyright status; no blanket commercial redistribution license found | **Do not rehost**. Show placeholder and official DailyMed link; measure label-level media metadata coverage. Seek written permission/legal review before rehosting. |
| NIH Pillbox historical images | Pillbox images were obtained from pharmacy/manufacturer products; archive is discontinued; terms do not expressly grant broad image redistribution rights | Unclear/unresolved; not safe to assume redistribution rights from public accessibility | Not used in POC; revisit only after written rights confirmation/legal review. |
| Manufacturer logos/symbols | May appear in SPL imprint text or label images | Trademark/copyright rights belong to manufacturers; logos are not needed for search | Do not display or redistribute manufacturer logos; preserve imprint text only. |
| Commercial pill identifier sites | Commercial/third-party databases | Terms prohibit scraping; not authoritative public source | Never scrape or use. |

The POC therefore shows a placeholder (“Reference photo / Photo not available”), official DailyMed media/label links on demand, and reports photographic limitation honestly. No artificial or generated medication photographs are ever produced.

## 4. Law-enforcement reference use

- The tool is positioned as a **reference aid**, not a forensic identification system, medical device, or legal conclusion.
- Required warnings are built into the UI and copied report text:
  - visual characteristics cannot confirm chemical composition;
  - counterfeit medications may imitate legitimate products;
  - controlled-substance classifications do not independently establish unlawful possession;
  - results do not independently establish reasonable suspicion or probable cause;
  - laboratory analysis may be necessary to confirm identity.
- The tool collects no personally identifiable information, case numbers, or evidence photographs; search runs locally in the browser; no search history is transmitted; camera OCR is not included in the initial release and no camera permission is requested.
- Law-enforcement reference use does not require a paid API subscription. Existing CopHub legal disclaimers and owner/attorney review still apply before production integration.

## 5. Update frequency and historical preservation

| Source | Observed/expected cadence | POC handling |
|---|---|---|
| FDA openFDA NDC | Daily | Scheduled GitHub Actions fetch targeted representative sample; compare marketing start/end dates; retain previous records not present in current sample in `historical.json`; flag conflicts |
| DailyMed SPL | Continuously updated; daily/weekly/monthly releases | Fetch per-SET-ID XML only for selected openFDA records; store source published/effective date; use current XML and retain prior appearance as historical when physical signature changes |
| DEA schedules | 21 CFR 1308 + Federal Register actions; annual/periodic lists | Link to official sources; retain openFDA labeler schedule with caveat; no fabricated Kansas schedule |
| RxNorm | Monthly/weekly releases | Store RxCUI from openFDA and link to RxNav; not bulk-ingested in POC |

Historical products are kept in a separate `historical.json` partition; current records are in `current.json`; combined deterministic search index is `search-index.json`. Discontinued records with past `marketing_end_date` are routed to historical status. Previous verified records that vanish from the latest sample are retained as historical with a clear reason. Physical-appearance changes between runs preserve the older appearance as a separate historical record rather than silently overwriting it.

## 6. Recommended architecture

- **Cloud processing:** GitHub Actions (free public repository) runs `scripts/sync-pills.mjs` in a time-limited Ubuntu runner. It calls openFDA NDC API and DailyMed SPL XML API in modest batches, writes raw XML only to the runner temp directory, parses and deletes it immediately, and never downloads full DailyMed archives. It writes only normalized JSON and metadata to `site/data/`.
- **Publishing:** validate counts, required fields, solid dosage forms, unique IDs, duplicate NDCs, source links, and meta-size consistency; fail closed preserving the last validated dataset; commit validated data and deploy static files to GitHub Pages. Version/date metadata and sync report are preserved; previous data remains in git history and historical partition.
- **Front end:** static HTML/CSS/ESM with deterministic local search, lazy index loading, optional explicit offline text index download with exact size shown, Cache Storage removal, no ads/AI/paid API; GitHub Pages URL is a standalone POC URL, isolated from CopHub production and beta.
- **Cost controls:** no paid services, no secrets for paid clouds, public GitHub Actions/Pages free allowances, bounded runner timeout and sample-size env caps; estimated monthly added cost $0.

## 7. Feasibility verdict and blockers/limits

**Viable for POC.** Remaining items before production integration/owner approval:

1. Confirm redistribution permissions for DailyMed labeler images / any historical Pillbox images; until then placeholders + official links only.
2. Expand sample to a full or near-full current solid oral corpus with batched cloud processing; measure runtime/bandwidth and decide whether daily incremental API or DailyMed daily archive processing is more efficient.
3. Independently validate controlled-substance schedules and add a separately verified Kansas classification source.
4. Complete a clinical/pharmacy-informed accuracy review and held-out validation beyond automated source validation.
5. Owner approval, CopHub UI integration plan, full CopHub regression suite, and production deployment approval.
