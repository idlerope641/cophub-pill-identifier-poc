# Photograph & Image Licensing Investigation

Date: 2027-01-01
Status: **No photograph set was confirmed legally reusable for rehosting in the POC. 0 photographs are redistributed.** The POC shows placeholders and official source links.

## 1. Manufacturer-submitted DailyMed SPL images (SPLIMAGE)

**What is available**
- DailyMed SPL XML and the `/spls/{SETID}/media.json` service list labeler-submitted SPLIMAGE files submitted to FDA with SPL labeling.
- SPLIMAGE Specification v3.0.2 (effective document linked from DailyMed) states images are *submitted by the firm* and must show obverse and reverse views with scales: <https://dailymed.nlm.nih.gov/dailymed/splimage-guidelines.cfm>. It contains technical submission guidance only; it contains no public copyright license or redistribution grant.

**Rights evidence**
- NLM Web Policies: works produced by the U.S. government are not subject to U.S. copyright, **but** NLM sites include documents, illustrations, photographs and other content contributed by or licensed from private individuals/companies that may be protected by U.S. and international copyright. Use beyond fair use requires written permission of the copyright holder; NLM cannot guarantee copyright status for any item: <https://www.nlm.nih.gov/web_policies.html>.
- NLM Data Terms: redistribution requires NLM attribution and no-endorsement notice; NLM disclaims responsibility for copyrighted material and does not provide legal advice: <https://www.nlm.nih.gov/databases/download.html>.

**Conclusion**
- Labeler-submitted photographs are third-party contributed content. Neither NLM nor FDA grants a blanket right to rehost them. **Decision: do not download, cache, transform, or redistribute DailyMed photographs in the POC; show placeholder and official label/media links only.** Written permission from the labeler or an explicit license is required before any production use.
- To measure whether photography could be useful later, the pipeline records **label-level SPL media metadata presence** (`mediaRefs` excluding `structure.jpg`). This is not verified obverse/reverse pill-photo coverage and is not mapped to a specific NDC strength.

## 2. Historical NIH/NLM Pillbox image library

**What is available**
- NLM archived the final Pillbox image library as a static ~1.09 GB ZIP (HTTP HEAD 2027-01-01: 1,086,480,436 bytes, Last-Modified 2021-07-26): <https://ftp.nlm.nih.gov/projects/pillbox/pillbox_production_images_full_202008.zip>.
- NLM NDC data portal description says the final image library is available for research and development: <https://datadiscovery.nlm.nih.gov/Chemicals-and-Drugs/Pillbox-Archived-Data/crzr-uvwg>.
- NLM retirement notice: Pillbox final data/image update remains available as static files for research, development and education, **will not be updated, and should not be used for pill identification**: <https://www.nlm.nih.gov/pubs/techbull/ja20/ja20_pillbox_discontinue.html>.
- Pillbox repository disclaimer: images and data were obtained from products acquired from a licensed pharmacy or product manufacturer; manufacturers may change appearance; data are not verified by FDA or NLM: <https://github.com/HHS/pillbox-data-process/blob/master/documentation/ABOUT.md>.
- Pillbox Terms of Service (repository `documentation/TERMS.md`): permits use of the Pillbox API to develop services that search/display/retrieve data, requires the NLM attribution notice, prohibits implying NLM endorsement and prohibits modifying/falsely representing API content as NLM. The terms do **not** expressly state that photographs are public domain or grant a separate image redistribution license: <https://github.com/HHS/pillbox-data-process/blob/master/documentation/TERMS.md>.
- NLM Web Policies state U.S. government works are not subject to U.S. copyright, while mixed/contributed content may be copyrighted and NLM cannot guarantee status. The Pillbox photographs were taken for a U.S. government program, which supports a public-domain argument, but per-image provenance is not documented in the archive metadata we inspected.
- A third-party GitHub mirror (`usarid/nlm-pillbox-images`) asserts the 2020 archive is CC0/public domain. That is a third-party characterization, **not an official NLM license statement**, and cannot be relied on as legal clearance.

**Conclusion**
- Pillbox images are the strongest candidate for lawful historical reuse under NLM's public-domain policy and Pillbox Terms, subject to attribution, no-endorsement and no-misrepresentation conditions. However, the official terms do not expressly resolve image copyright/provenance per file, and NLM says the archive is not updated and should not be used for identification.
- **Decision: do not redistribute Pillbox images in the POC pending written confirmation from NLM or legal counsel.** No commercial pill-identifier scraping was used. No artificial/generated pill photographs were created.

## 3. Other image sources reviewed

| Source | Finding | POC decision |
|---|---|---|
| Manufacturer logos / brand marks embedded in labels | Trademark/copyright belong to manufacturers; not needed for deterministic text search | Not displayed or redistributed |
| Commercial pill identifier sites (e.g., Drugs.com, WebMD, Lexicomp) | Terms restrict scraping/reuse; not authoritative government sources | Never scraped; external fallback link only (user-initiated, no search text passed) |
| RxImage / old NLM image APIs | Retired with Pillbox; no current programmatic redistribution license found | Not used |
| Generated / synthetic images | Would not be authentic evidence and could mislead | Never used |

## 4. POC implementation and next steps

- **Verified reference photographs redistributed: 0.**
- POC displays a clearly labeled placeholder ("Reference photo" / "Photo not available"), links to the official DailyMed label and media metadata endpoint, and never loads entire image libraries.
- Before any production photo feature:
  1. Obtain written license/permission from NLM for Pillbox archive images (including confirmation of public-domain provenance) and from labelers for DailyMed SPLIMAGE submissions, or use a source with an explicit compatible license.
  2. Confirm attribution, no-endorsement, modification, caching and redistribution requirements in writing.
  3. Add per-image provenance/license metadata and a takedown process.
  4. Keep historical images clearly labeled as historical and not current identification evidence.
