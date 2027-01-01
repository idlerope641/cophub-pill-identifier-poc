// Independent accuracy benchmark for the full-corpus Pill Identifier POC.
// - >=1,000 representative records (default 1,200)
// - explicit untouched holdout split (records never used in the original POC/engine development)
// - separate challenges for missing, ambiguous, partial, transcription-ambiguity,
//   discontinued, and incomplete-physical-characteristic records
// - fresh official-source verification (openFDA NDC API + DailyMed SPL XML)
// This is automated source validation, not independent human pharmacy/clinical review.
import fs from 'node:fs/promises'
import fss from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { createPillSearch, normalizeImprint, normalizeText } from '../site/search.mjs'
import { decodeIndex } from '../site/codec.mjs'
import { parseSplLabel, normalizeName } from './lib/spl.mjs'
import { normalizeImprint as utilNormalizeImprint, canonicalColor, canonicalShape, cleanString } from './lib/pill-utils.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DATA = path.join(ROOT, 'site', 'data')
const DOCS = path.join(ROOT, 'docs')
const VERIFY_SOURCE = process.env.BENCHMARK_VERIFY_SOURCE !== '0' && !process.argv.includes('--no-verify-source')
const VERIFY_LIMIT = Number(process.env.BENCHMARK_VERIFY_LIMIT || 0)
const TARGET = Math.max(1000, Number(process.env.BENCHMARK_TARGET || 1200))
const HALF = Math.floor(TARGET / 2)
const SALT = 'cophub-pill-benchmark-v2'
const OPENFDA_BASE = 'https://api.fda.gov/drug/ndc.json'
const DAILYMED_BASE = 'https://dailymed.nlm.nih.gov/dailymed/services/v2/spls'
const RAW_TMP = path.join(os.tmpdir(), `cophub-pill-bench-raw-${process.pid}`)

const hash = (v) => crypto.createHash('sha256').update(`${SALT}:${v}`).digest('hex')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// Independent exact-match oracle for false-positive measurement (does not call search.mjs matching code).
function officialExactMatch(record, params) {
  if (!record?.imprint) return false
  const sides = [params.imprint1, params.imprint2].map((v) => utilNormalizeImprint(v)).filter((s) => s.compact)
  if (!sides.length) return false
  const parts = (record.imprintParts?.length ? record.imprintParts : record.imprint.split(/[;|/]+/)).map((p) => utilNormalizeImprint(p)).filter((p) => p.compact)
  const fullCompact = utilNormalizeImprint(record.imprint).compact
  const recTokens = utilNormalizeImprint(record.imprint).tokens
  const key = (tokens) => [...tokens].sort().join('\u0001')
  if (sides.length === 1) {
    const s = sides[0]
    return s.compact === fullCompact || parts.some((p) => p.compact === s.compact) || (s.tokens.length > 0 && key(s.tokens) === key(recTokens))
  }
  const combinedCompact = sides.map((s) => s.compact).join('')
  if (combinedCompact === fullCompact) return true
  const combinedTokens = sides.flatMap((s) => s.tokens)
  return combinedTokens.length > 0 && key(combinedTokens) === key(recTokens)
}

function recordMatchesName(record, query) {
  const qtokens = normalizeText(query).split(' ').filter(Boolean)
  if (!qtokens.length) return false
  const nameTokens = new Set(normalizeText([
    record.brandName, record.genericName, record.labelerName,
    ...(record.activeIngredients ?? []).map((x) => x?.name),
  ].filter(Boolean).join(' ')).split(' ').filter(Boolean))
  return qtokens.every((qt) => [...nameTokens].some((nt) => nt === qt || (qt.length >= 2 && nt.startsWith(qt)) || (qt.length >= 3 && nt.includes(qt))))
}

async function fetchWithRetry(url, { asJson = false, timeoutMs = 30000, retries = 2, retry404 = false } = {}) {
  let lastErr
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), timeoutMs)
    try {
      const res = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': 'CopHub-Pill-Identifier-POC/0.3 benchmark' } })
      clearTimeout(timer)
      if (res.status === 404) {
        if (retry404 && attempt < retries) { await sleep(1000 * (attempt + 1)); continue }
        const e = new Error('HTTP 404'); e.status = 404; throw e
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const text = await res.text()
      return asJson ? JSON.parse(text) : text
    } catch (err) {
      clearTimeout(timer)
      lastErr = err
      if (attempt < retries) await sleep(700 * (attempt + 1))
    }
  }
  throw lastErr
}

async function verifySource(records, all) {
  const result = { checked: 0, openFdaVerified: 0, openFdaMismatches: [], dailyMedChecked: 0, dailyMedVerified: 0, dailyMedMismatches: [], dailyMedUnavailable: 0, dailyMedFetchFailures: 0, rawFilesWritten: 0, rawFilesDeleted: 0 }
  const recordsToCheck = VERIFY_LIMIT > 0 ? records.slice(0, VERIFY_LIMIT) : records
  const byNdc = new Map()
  const batchSize = 12
  for (let i = 0; i < recordsToCheck.length; i += batchSize) {
    const batch = recordsToCheck.slice(i, i + batchSize)
    const search = batch.map((r) => `product_ndc:"${r.productNdc}"`).join(' OR ')
    try {
      const data = await fetchWithRetry(`${OPENFDA_BASE}?${new URLSearchParams({ search, limit: String(Math.min(batch.length + 5, 100)) })}`, { asJson: true })
      for (const o of data.results ?? []) byNdc.set(String(o.product_ndc), o)
    } catch (err) {
      result.openFdaMismatches.push({ batch: i, error: String(err.message) })
    }
    await sleep(120)
  }
  for (const r of recordsToCheck) {
    result.checked++
    const fresh = byNdc.get(r.productNdc)
    if (!fresh) { result.openFdaMismatches.push({ ndc: r.productNdc, issue: 'not returned by fresh openFDA read' }); continue }
    const checks = [
      ['brandName', cleanString(fresh.brand_name), r.brandName],
      ['genericName', cleanString(fresh.generic_name), r.genericName],
      ['dosageForm', cleanString(fresh.dosage_form), r.dosageForm],
      ['labelerName', cleanString(fresh.labeler_name), r.labelerName],
      ['deaSchedule', cleanString(fresh.dea_schedule)?.toUpperCase() || null, r.deaSchedule],
    ]
    const mism = checks.filter(([, a, b]) => normalizeName(a) !== normalizeName(b))
    if (mism.length) result.openFdaMismatches.push({ ndc: r.productNdc, fields: mism.map(([f, a, b]) => ({ field: f, fresh: a, stored: b })) })
    else result.openFdaVerified++
  }
  if (VERIFY_SOURCE) {
    await fs.mkdir(RAW_TMP, { recursive: true })
    const uniqueSetIds = [...new Set(recordsToCheck.map((r) => r.source?.dailyMedSetId).filter(Boolean))]
    const freshByNdc = new Map()
    const failedSetIds = new Set()
    let cursor = 0
    async function worker() {
      while (cursor < uniqueSetIds.length) {
        const setid = uniqueSetIds[cursor++]
        let raw = null
        try {
          const xml = await fetchWithRetry(`${DAILYMED_BASE}/${encodeURIComponent(setid)}.xml`, { timeoutMs: 30000, retries: 2, retry404: true })
          raw = path.join(RAW_TMP, `${setid}.xml`)
          await fs.writeFile(raw, xml, 'utf8')
          result.rawFilesWritten++
          const parsed = parseSplLabel(await fs.readFile(raw, 'utf8'))
          await fs.unlink(raw); raw = null; result.rawFilesDeleted++
          for (const p of parsed.products) freshByNdc.set(String(p.ndc).replace(/[^0-9]/g, ''), p)
        } catch (err) {
          if (err?.status === 404) { failedSetIds.add(setid); result.dailyMedUnavailable++ }
          else { failedSetIds.add(setid); result.dailyMedFetchFailures++ }
          if (raw) { try { await fs.unlink(raw); result.rawFilesDeleted++ } catch {} }
        }
      }
    }
    await Promise.all(Array.from({ length: 8 }, () => worker()))
    await fs.rm(RAW_TMP, { recursive: true, force: true })
    for (const r of recordsToCheck) {
      if (!r.source?.dailyMedSetId) continue
      result.dailyMedChecked++
      if (failedSetIds.has(r.source.dailyMedSetId)) {
        // Already counted as unavailable/fetch failure; do not treat unavailable archived labels as field mismatches.
        continue
      }
      const fresh = freshByNdc.get(String(r.productNdc).replace(/[^0-9]/g, ''))
      if (!fresh) { result.dailyMedMismatches.push({ ndc: r.productNdc, issue: 'NDC not found in fetched SPL label' }); continue }
      const mismatch = []
      if (normalizeImprint(r.imprint ?? '').compact !== normalizeImprint(fresh.imprint ?? '').compact) mismatch.push({ field: 'imprint', fresh: fresh.imprint, stored: r.imprint })
      const freshColors = [...new Set((fresh.colors ?? []).map(canonicalColor).filter(Boolean))].sort()
      const freshShapes = [...new Set((fresh.shapes ?? []).map(canonicalShape).filter(Boolean))].sort()
      if (JSON.stringify([...(r.colors ?? [])].sort()) !== JSON.stringify(freshColors)) mismatch.push({ field: 'colors', fresh: freshColors, stored: r.colors })
      if (JSON.stringify([...(r.shapes ?? [])].sort()) !== JSON.stringify(freshShapes)) mismatch.push({ field: 'shapes', fresh: freshShapes, stored: r.shapes })
      if (r.sizeMm !== fresh.sizeMm && !(r.sizeMm == null && fresh.sizeMm == null)) mismatch.push({ field: 'sizeMm', fresh: fresh.sizeMm, stored: r.sizeMm })
      if (r.scoreValue !== fresh.scoreValue && !(r.scoreValue == null && fresh.scoreValue == null)) mismatch.push({ field: 'scoreValue', fresh: fresh.scoreValue, stored: r.scoreValue })
      if (mismatch.length) result.dailyMedMismatches.push({ ndc: r.productNdc, fields: mismatch })
      else result.dailyMedVerified++
    }
  }
  return result
}

function classKeys(r) {
  const compact = utilNormalizeImprint(r.imprint ?? '').compact
  return {
    historical: r.status === 'historical',
    controlled: !!(r.federalSchedule || r.deaSchedule),
    incomplete: !r.imprint || !r.colors?.length || !r.shapes?.length || r.sizeMm == null,
    multiPart: (r.imprintParts?.length ?? 0) > 1 && !!r.imprint,
    shortImprint: !!r.imprint && compact.length <= 3,
    otc: r.source?.bucket === 'otc' || /OTC/i.test(r.productType ?? ''),
    rx: r.source?.bucket === 'rx' || /PRESCRIPTION/i.test(r.productType ?? ''),
    brandGenericDistinct: !!(r.brandName && r.genericName && normalizeName(r.brandName) !== normalizeName(r.genericName)),
  }
}
function buildPrefixGroups(all) {
  const groups = new Map()
  for (const r of all) {
    const key = utilNormalizeImprint(r.imprint ?? '').compact.slice(0, 4)
    if (!key || key.length < 4) continue
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(r)
  }
  return groups
}

const QUOTAS = [
  ['historical', 40],
  ['controlled', 80],
  ['incomplete', 120],
  ['multiPart', 60],
  ['similar', 80],
  ['shortImprint', 50],
  ['otc', 70],
  ['rx', 60],
  ['brandGenericDistinct', 40],
]
function selectSplit(all, { excludeIds = new Set(), target, prefixGroups, saltOffset = '' }) {
  const pool = all.filter((r) => !excludeIds.has(r.id))
  const selected = []
  const seen = new Set()
  const add = (r) => { if (r && !seen.has(r.id) && selected.length < target) { seen.add(r.id); selected.push(r) } }
  const byHash = (arr) => arr.slice().sort((a, b) => hash(saltOffset + a.id).localeCompare(hash(saltOffset + b.id)))
  const groupMembers = (r) => {
    const k = utilNormalizeImprint(r.imprint ?? '').compact.slice(0, 4)
    return k.length >= 4 && (prefixGroups.get(k)?.length ?? 0) > 1
  }
  for (const [stratum, quota] of QUOTAS) {
    let candidates
    if (stratum === 'historical') candidates = pool.filter((r) => r.status === 'historical')
    else if (stratum === 'controlled') candidates = pool.filter((r) => classKeys(r).controlled)
    else if (stratum === 'incomplete') candidates = pool.filter((r) => classKeys(r).incomplete)
    else if (stratum === 'multiPart') candidates = pool.filter((r) => classKeys(r).multiPart)
    else if (stratum === 'similar') candidates = pool.filter(groupMembers)
    else if (stratum === 'shortImprint') candidates = pool.filter((r) => classKeys(r).shortImprint)
    else if (stratum === 'otc') candidates = pool.filter((r) => classKeys(r).otc)
    else if (stratum === 'rx') candidates = pool.filter((r) => classKeys(r).rx)
    else if (stratum === 'brandGenericDistinct') candidates = pool.filter((r) => classKeys(r).brandGenericDistinct)
    else candidates = []
    byHash(candidates).slice(0, quota).forEach(add)
  }
  byHash(pool).forEach(add)
  return selected.slice(0, target)
}

function computeMetrics(rows) {
  const exactRows = rows.filter((r) => r.expectedKind === 'exact')
  const nameRows = rows.filter((r) => r.expectedKind === 'name')
  const count = (arr, fn) => arr.filter(fn).length
  const pct = (n, d) => (d ? n / d : 0)
  const uniqueExact = exactRows.filter((r) => r.exactResultCount === 1)
  const sharedExact = exactRows.filter((r) => r.exactResultCount > 1)
  return {
    total: rows.length,
    exactImprintQueries: exactRows.length,
    nameIncompleteQueries: nameRows.length,
    exactMatchAccuracy: pct(count(exactRows, (r) => r.exactMatchAccuracy), exactRows.length),
    exactMatchAccuracyCount: count(exactRows, (r) => r.exactMatchAccuracy),
    exactTop1: pct(count(exactRows, (r) => r.targetTop1), exactRows.length),
    exactTop1Count: count(exactRows, (r) => r.targetTop1),
    exactTop5: pct(count(exactRows, (r) => r.targetTop5), exactRows.length),
    exactTop5Count: count(exactRows, (r) => r.targetTop5),
    nameTop1: pct(count(nameRows, (r) => r.targetTop1), nameRows.length),
    nameTop5: pct(count(nameRows, (r) => r.targetTop5), nameRows.length),
    nameTop5Count: count(nameRows, (r) => r.targetTop5),
    nameValidTopType: pct(count(nameRows, (r) => r.topType === 'name' || r.topType === 'filter'), nameRows.length),
    topResultAccuracy: pct(count(rows, (r) => r.targetTop1), rows.length),
    topResultAccuracyCount: count(rows, (r) => r.targetTop1),
    topFiveRecall: pct(count(rows, (r) => r.targetTop5), rows.length),
    topFiveRecallCount: count(rows, (r) => r.targetTop5),
    inResultsRecall: pct(count(rows, (r) => r.targetInResults), rows.length),
    falsePositiveExactMatches: rows.reduce((n, r) => n + r.falsePositiveExact, 0),
    missingRecordsTop5: count(rows, (r) => !r.targetTop5),
    missingRecordsAll: count(rows, (r) => !r.targetInResults),
    nameFalseExactDesignations: count(nameRows, (r) => r.topType === 'exact'),
    uniqueExactImprintQueries: uniqueExact.length,
    uniqueExactTop1: pct(count(uniqueExact, (r) => r.targetTop1), uniqueExact.length),
    uniqueExactTop1Count: count(uniqueExact, (r) => r.targetTop1),
    uniqueExactTop5: pct(count(uniqueExact, (r) => r.targetTop5), uniqueExact.length),
    sharedExactImprintQueries: sharedExact.length,
    sharedExactTop1: pct(count(sharedExact, (r) => r.targetTop1), sharedExact.length),
    sharedExactTop1Count: count(sharedExact, (r) => r.targetTop1),
    sharedExactTop5: pct(count(sharedExact, (r) => r.targetTop5), sharedExact.length),
    sharedExactTop5Count: count(sharedExact, (r) => r.targetTop5),
    averageExactResultsPerExactQuery: exactRows.length ? exactRows.reduce((n, r) => n + r.exactResultCount, 0) / exactRows.length : 0,
    maxExactResultsForQuery: exactRows.reduce((n, r) => Math.max(n, r.exactResultCount), 0),
  }
}

function buildQuery(r, indexInSplit) {
  if (r.imprint) {
    const parts = r.imprintParts?.length ? r.imprintParts : r.imprint.split(/[;|/]+/).map((s) => s.trim()).filter(Boolean)
    if (parts.length > 1 && indexInSplit % 3 === 0) return { queryType: 'two-side-exact', params: { imprint1: parts[0], imprint2: parts.slice(1).join(' ') }, expectedKind: 'exact' }
    return { queryType: 'exact-imprint', params: { imprint1: r.imprint }, expectedKind: 'exact' }
  }
  return { queryType: 'name-incomplete-physical', params: { name: r.brandName || r.genericName || r.productNdc }, expectedKind: 'name' }
}

async function main() {
  const meta = JSON.parse(await fs.readFile(path.join(DATA, 'meta.json'), 'utf8'))
  const devSample = JSON.parse(await fs.readFile(path.join(DOCS, 'dev-sample-ids.json'), 'utf8'))
  const devIds = new Set(devSample.ids ?? [])
  const rawIndexText = await fs.readFile(path.join(DATA, 'search-index.json'), 'utf8')
  let t0 = performance.now()
  const rawIndex = JSON.parse(rawIndexText)
  const tParse = performance.now() - t0
  t0 = performance.now()
  const all = decodeIndex(rawIndex)
  const tDecode = performance.now() - t0
  t0 = performance.now()
  const engine = createPillSearch(all)
  const tPrepare = performance.now() - t0
  const indexLoad = { indexJsonParseMs: tParse, decodeRecordsMs: tDecode, prepareSearchEngineMs: tPrepare, totalMs: tParse + tDecode + tPrepare, records: all.length, heapUsedBytes: process.memoryUsage().heapUsed, rssBytes: process.memoryUsage().rss }
  const prefixGroups = buildPrefixGroups(all)

  // Untouched holdout: exclude every record from the original development/tuning sample.
  const holdout = selectSplit(all, { excludeIds: devIds, target: HALF, prefixGroups, saltOffset: 'holdout:' })
  const holdoutIds = new Set(holdout.map((r) => r.id))
  const dev = selectSplit(all, { excludeIds: holdoutIds, target: TARGET - holdout.length, prefixGroups, saltOffset: 'dev:' })
  const benchmark = [
    ...dev.map((r) => ({ r, split: 'dev' })),
    ...holdout.map((r) => ({ r, split: 'holdout' })),
  ]
  const rows = []
  const latencies = []
  for (let i = 0; i < benchmark.length; i++) {
    const { r, split } = benchmark[i]
    const q = buildQuery(r, split === 'holdout' ? holdout.indexOf(r) : dev.indexOf(r))
    const start = performance.now()
    const out = engine.search({ ...q.params, pageSize: 50 })
    latencies.push(performance.now() - start)
    const top = out.results[0]
    const top5 = out.results.slice(0, 5)
    const targetTop1 = top?.record.id === r.id
    const targetTop5 = top5.some((x) => x.record.id === r.id)
    const targetInResults = out.results.some((x) => x.record.id === r.id)
    let exactMatchAccuracy = false
    if (q.expectedKind === 'exact') exactMatchAccuracy = !!top && top.matchType === 'exact' && officialExactMatch(top.record, q.params)
    else exactMatchAccuracy = !!top && (top.matchType === 'name' || top.matchType === 'filter') && recordMatchesName(top.record, q.params.name)
    let falsePositiveExact = 0
    if (q.expectedKind === 'exact') {
      for (const x of out.results) if (x.matchType === 'exact' && !officialExactMatch(x.record, q.params)) falsePositiveExact++
    } else {
      for (const x of out.results) if (x.matchType === 'exact') falsePositiveExact++
    }
    rows.push({ id: r.id, ndc: r.productNdc, split, status: r.status, queryType: q.queryType, params: q.params, expectedKind: q.expectedKind, targetTop1, targetTop5, targetInResults, exactMatchAccuracy, falsePositiveExact, total: out.total, topType: top?.matchType ?? null, topNdc: top?.record?.productNdc ?? null, exactCount: out.exactCount, exactResultCount: out.exactCount, approximateCount: out.approximateCount })
  }
  const devRows = rows.filter((r) => r.split === 'dev')
  const holdoutRows = rows.filter((r) => r.split === 'holdout')
  const strata = {
    total: benchmark.length,
    dev: dev.length,
    holdout: holdout.length,
    current: benchmark.filter((x) => x.r.status === 'current').length,
    historical: benchmark.filter((x) => x.r.status === 'historical').length,
    rx: benchmark.filter((x) => x.r.source?.bucket === 'rx').length,
    otc: benchmark.filter((x) => x.r.source?.bucket === 'otc').length,
    controlled: benchmark.filter((x) => classKeys(x.r).controlled).length,
    federalVerified: benchmark.filter((x) => x.r.federalScheduleStatus === 'verified_match').length,
    kansasVerified: benchmark.filter((x) => x.r.kansasScheduleStatus === 'verified_match').length,
    incompletePhysical: benchmark.filter((x) => classKeys(x.r).incomplete).length,
    missingImprint: benchmark.filter((x) => !x.r.imprint).length,
    multiPartImprint: benchmark.filter((x) => classKeys(x.r).multiPart).length,
    similarImprintMembers: benchmark.filter((x) => {
      const k = utilNormalizeImprint(x.r.imprint ?? '').compact.slice(0, 4)
      return k.length >= 4 && (prefixGroups.get(k)?.length ?? 0) > 1
    }).length,
    shortImprints: benchmark.filter((x) => classKeys(x.r).shortImprint).length,
    brandAndGenericDistinct: benchmark.filter((x) => classKeys(x.r).brandGenericDistinct).length,
    holdoutOverlapWithDevSample: holdout.filter((r) => devIds.has(r.id)).length,
    devFromOriginalSample: dev.filter((r) => devIds.has(r.id)).length,
  }

  // --- Challenge sets -------------------------------------------------------
  const byHash = (arr) => arr.slice().sort((a, b) => hash('challenge:' + a.id).localeCompare(hash('challenge:' + b.id)))
  // Partial imprint challenge (100 records)
  const partialRows = []
  // Genuine partial queries: a strict character prefix of a single-part imprint, where
  // the query is NOT already an exact match for the target record under the independent rule.
  const partialPool = byHash(all.filter((r) => {
    if (!r.imprint || /[;|/]/.test(r.imprint)) return false
    const imp = utilNormalizeImprint(r.imprint).compact
    if (imp.length < 6) return false
    const q = imp.slice(0, Math.max(3, Math.min(5, imp.length - 2)))
    return !officialExactMatch(r, { imprint1: q })
  }))
  for (const r of partialPool) {
    if (partialRows.length >= 100) break
    const imp = utilNormalizeImprint(r.imprint).compact
    const q = imp.slice(0, Math.max(3, Math.min(5, imp.length - 2)))
    if (officialExactMatch(r, { imprint1: q })) continue
    const out = engine.search({ imprint1: q, pageSize: 50 })
    const target = out.results.find((x) => x.record.id === r.id)
    partialRows.push({ id: r.id, query: q, targetInTop5: out.results.slice(0, 5).some((x) => x.record.id === r.id), targetInResults: !!target, targetMatchType: target?.matchType ?? null, targetDesignatedExact: target?.matchType === 'exact', exactResults: out.exactCount, approximateResults: out.approximateCount, anyExact: out.exactCount > 0, topType: out.results[0]?.matchType ?? null })
  }
  // Transcription-ambiguity challenge (100 records with digits/ambiguous characters)
  const ambiguityRows = []
  for (const r of byHash(benchmark.map((x) => x.r).filter((r) => r.imprint && /[01I8B5S]/i.test(r.imprint)))) {
    if (ambiguityRows.length >= 100) break
    const variant = r.imprint.toUpperCase().replace(/0/g, 'O').replace(/1/g, 'I').replace(/8/g, 'B').replace(/5/g, 'S')
    if (variant === r.imprint.toUpperCase()) continue
    const out = engine.search({ imprint1: variant, pageSize: 50 })
    const target = out.results.find((x) => x.record.id === r.id)
    const officialVariantExists = all.some((x) => officialExactMatch(x, { imprint1: variant }))
    ambiguityRows.push({ id: r.id, query: variant, targetInTop5: out.results.slice(0, 5).some((x) => x.record.id === r.id), targetInResults: !!target, targetMatchType: target?.matchType ?? null, targetDesignatedExact: target?.matchType === 'exact', anyExact: out.exactCount > 0, exactResults: out.exactCount, officialImprintForVariantExists: officialVariantExists, topType: out.results[0]?.matchType ?? null })
  }
  // Missing-record challenge: strings that are not valid imprints/names in the corpus.
  const missingRows = []
  for (let i = 0; i < 100; i++) {
    const token = 'QXZ' + hash('missing:' + i).slice(0, 8).toUpperCase()
    const out = engine.search({ imprint1: token, pageSize: 50 })
    const falseExact = out.results.filter((x) => x.matchType === 'exact').length
    missingRows.push({ query: token, queryType: 'nonexistent-imprint', total: out.total, exactResults: out.exactCount, approximateResults: out.approximateCount, falsePositiveExact: falseExact })
  }
  // Ambiguous exact-imprint challenge: choose records whose exact imprint is shared by at least two records.
  const imprintGroupCounts = new Map()
  for (const r of all) {
    const c = utilNormalizeImprint(r.imprint ?? '').compact
    if (c) imprintGroupCounts.set(c, (imprintGroupCounts.get(c) ?? 0) + 1)
  }
  const ambiguousRows = []
  for (const r of byHash(all.filter((r) => r.imprint && (imprintGroupCounts.get(utilNormalizeImprint(r.imprint).compact) ?? 0) >= 2))) {
    if (ambiguousRows.length >= 100) break
    const out = engine.search({ imprint1: r.imprint, pageSize: 50 })
    const top5 = out.results.slice(0, 5)
    const targetHit = top5.find((x) => x.record.id === r.id)
    const falseExact = out.results.filter((x) => x.matchType === 'exact' && !officialExactMatch(x.record, { imprint1: r.imprint })).length
    ambiguousRows.push({ id: r.id, imprint: r.imprint, groupSize: imprintGroupCounts.get(utilNormalizeImprint(r.imprint).compact), exactResults: out.exactCount, reportedAsMultiple: out.exactCount >= 2, targetInTop5: !!targetHit, targetInResults: out.results.some((x) => x.record.id === r.id), falsePositiveExact: falseExact })
  }
  // Discontinued / historical status challenge
  const discontinuedPool = byHash(all.filter((r) => r.status === 'historical' && r.imprint)).slice(0, 60)
  const discontinuedRows = []
  for (const r of discontinuedPool) {
    const out = engine.search({ imprint1: r.imprint, status: 'historical', pageSize: 50 })
    const currentOnly = engine.search({ imprint1: r.imprint, status: 'current', pageSize: 50 })
    discontinuedRows.push({ id: r.id, imprint: r.imprint, historicalSearchReturnsTarget: out.results.some((x) => x.record.id === r.id), historicalSearchOnlyHistorical: out.total > 0 && out.results.every((x) => x.record.status === 'historical'), currentOnlyExcludesHistoricalTarget: !currentOnly.results.some((x) => x.record.id === r.id), historicalSearchTotal: out.total })
  }
  // Incomplete physical-characteristics challenge
  const incompletePool = byHash(all.filter((r) => classKeys(r).incomplete && (r.brandName || r.genericName))).slice(0, 100)
  const incompleteRows = []
  for (const r of incompletePool) {
    const q = r.brandName || r.genericName
    const out = engine.search({ name: q, pageSize: 50 })
    const top = out.results[0]
    incompleteRows.push({ id: r.id, query: q, missingImprint: !r.imprint, missingColor: !r.colors?.length, missingShape: !r.shapes?.length, missingSize: r.sizeMm == null, targetInTop5: out.results.slice(0, 5).some((x) => x.record.id === r.id), targetInResults: out.results.some((x) => x.record.id === r.id), topType: top?.matchType ?? null, exactDesignations: out.exactCount })
  }

  const lat = latencies.slice().sort((a, b) => a - b)
  const latency = { meanMs: lat.reduce((a, b) => a + b, 0) / (lat.length || 1), p50Ms: lat[Math.floor(lat.length * 0.5)] ?? 0, p95Ms: lat[Math.floor(lat.length * 0.95)] ?? 0, p99Ms: lat[Math.floor(lat.length * 0.99)] ?? 0, maxMs: lat[lat.length - 1] ?? 0, samples: lat.length }
  let sourceVerification = null
  if (VERIFY_SOURCE) {
    console.log(`Re-fetching fresh official sources for ${benchmark.length} benchmark records...`)
    sourceVerification = await verifySource(benchmark.map((x) => x.r), all)
  }
  const metrics = computeMetrics(rows)
  const holdoutMetrics = computeMetrics(holdoutRows)
  const devMetrics = computeMetrics(devRows)
  const pct = (n, d) => (d ? n / d : 0)
  const challenges = {
    partialImprint: {
      total: partialRows.length,
      targetInTop5: partialRows.filter((r) => r.targetInTop5).length,
      percentTop5: pct(partialRows.filter((r) => r.targetInTop5).length, partialRows.length),
      targetInResults: partialRows.filter((r) => r.targetInResults).length,
      targetDesignatedExact: partialRows.filter((r) => r.targetDesignatedExact).length,
      anyExactMatch: partialRows.filter((r) => r.anyExact).length,
      rows: partialRows,
    },
    transcriptionAmbiguity: {
      total: ambiguityRows.length,
      targetInTop5: ambiguityRows.filter((r) => r.targetInTop5).length,
      percentTop5: pct(ambiguityRows.filter((r) => r.targetInTop5).length, ambiguityRows.length),
      targetInResults: ambiguityRows.filter((r) => r.targetInResults).length,
      targetDesignatedExact: ambiguityRows.filter((r) => r.targetDesignatedExact).length,
      anyExactMatch: ambiguityRows.filter((r) => r.anyExact).length,
      exactWhenNoOfficialVariantExists: ambiguityRows.filter((r) => r.anyExact && !r.officialImprintForVariantExists).length,
      rows: ambiguityRows,
    },
    missingRecords: {
      total: missingRows.length,
      returnedZero: missingRows.filter((r) => r.total === 0).length,
      returnedAny: missingRows.filter((r) => r.total > 0).length,
      falsePositiveExact: missingRows.reduce((n, r) => n + r.falsePositiveExact, 0),
      rows: missingRows,
    },
    ambiguousExactImprints: {
      total: ambiguousRows.length,
      reportedAsMultiple: ambiguousRows.filter((r) => r.reportedAsMultiple).length,
      targetInTop5: ambiguousRows.filter((r) => r.targetInTop5).length,
      targetInResults: ambiguousRows.filter((r) => r.targetInResults).length,
      falsePositiveExact: ambiguousRows.reduce((n, r) => n + r.falsePositiveExact, 0),
      rows: ambiguousRows,
    },
    discontinued: {
      total: discontinuedRows.length,
      historicalSearchReturnsTarget: discontinuedRows.filter((r) => r.historicalSearchReturnsTarget).length,
      historicalSearchOnlyHistorical: discontinuedRows.filter((r) => r.historicalSearchOnlyHistorical).length,
      currentOnlyExcludesHistoricalTarget: discontinuedRows.filter((r) => r.currentOnlyExcludesHistoricalTarget).length,
      rows: discontinuedRows,
    },
    incompletePhysical: {
      total: incompleteRows.length,
      targetInTop5: incompleteRows.filter((r) => r.targetInTop5).length,
      targetInResults: incompleteRows.filter((r) => r.targetInResults).length,
      percentTop5: pct(incompleteRows.filter((r) => r.targetInTop5).length, incompleteRows.length),
      exactDesignations: incompleteRows.reduce((n, r) => n + r.exactDesignations, 0),
      rows: incompleteRows,
    },
  }
  const report = {
    schema: 2,
    generatedAt: new Date().toISOString(),
    datasetGeneratedAt: meta.generatedAt,
    datasetSyncDate: meta.syncDate,
    datasetRecords: all.length,
    methodology: 'Deterministic stratified benchmark across the published full-corpus dataset. The holdout split excludes every record from the original 343-record sample used to develop/tune the POC engine, and holdout records were not used for engine tuning. Query expectations come from official openFDA NDC and DailyMed SPL fields and are re-verified against fresh official source reads in the cloud runner when enabled. This is automated source validation, not independent human pharmacy/clinical review.',
    holdoutDefinition: { excludedDevSampleIds: devIds.size, overlapWithDevSample: strata.holdoutOverlapWithDevSample, holdoutRecords: holdout.length, devRecords: dev.length },
    strata,
    metrics,
    holdout: holdoutMetrics,
    dev: devMetrics,
    challenges,
    searchLatencyMs: latency,
    indexLoad,
    sourceVerification,
    failures: rows.filter((r) => !r.targetTop5 || !r.exactMatchAccuracy).slice(0, 60),
    limitations: [
      'Automated official-source validation, not independent human pharmacy/clinical review.',
      'Queries are generated from official labeling physical fields; this measures retrieval/ranking and exact-vs-approximate designation, not forensic chemical accuracy.',
      'Photographs are not redistributed or visually compared; the benchmark does not assess photographic similarity.',
      'Strict target-NDC top-1 can be lower than exact-match accuracy where multiple NDC listings legitimately share the same imprint and the query has no distinguishing physical filters.',
      'Missing-record challenges use random impossible strings; they test absence of false exact/approximate matches for those strings, not every possible missing medication.',
      'Latency measured in Node.js on the cloud runner; mobile browser performance is measured separately.',
    ],
  }
  await fs.writeFile(path.join(DOCS, 'benchmark-report.json'), JSON.stringify(report, null, 2) + '\n', 'utf8')
  console.log(JSON.stringify({
    datasetRecords: all.length,
    strata,
    metrics,
    holdout: holdoutMetrics,
    challenges: {
      partial: { total: challenges.partialImprint.total, top5: challenges.partialImprint.targetInTop5, targetExact: challenges.partialImprint.targetDesignatedExact, anyExact: challenges.partialImprint.anyExactMatch },
      ambiguity: { total: challenges.transcriptionAmbiguity.total, top5: challenges.transcriptionAmbiguity.targetInTop5, targetExact: challenges.transcriptionAmbiguity.targetDesignatedExact, anyExact: challenges.transcriptionAmbiguity.anyExactMatch, exactWithoutOfficialVariant: challenges.transcriptionAmbiguity.exactWhenNoOfficialVariantExists },
      missing: { total: challenges.missingRecords.total, zero: challenges.missingRecords.returnedZero, falseExact: challenges.missingRecords.falsePositiveExact },
      ambiguousExact: { total: challenges.ambiguousExactImprints.total, multiple: challenges.ambiguousExactImprints.reportedAsMultiple, top5: challenges.ambiguousExactImprints.targetInTop5, falseExact: challenges.ambiguousExactImprints.falsePositiveExact },
      discontinued: challenges.discontinued,
      incomplete: { total: challenges.incompletePhysical.total, top5: challenges.incompletePhysical.targetInTop5, exactDesignations: challenges.incompletePhysical.exactDesignations },
    },
    latency,
    indexLoad,
    sourceVerification: sourceVerification ? { checked: sourceVerification.checked, openFdaVerified: sourceVerification.openFdaVerified, openFdaMismatches: sourceVerification.openFdaMismatches.length, dailyMedChecked: sourceVerification.dailyMedChecked, dailyMedVerified: sourceVerification.dailyMedVerified, dailyMedUnavailable: sourceVerification.dailyMedUnavailable, dailyMedFetchFailures: sourceVerification.dailyMedFetchFailures, dailyMedMismatches: sourceVerification.dailyMedMismatches.length } : null,
  }, null, 2))
}
main().catch((err) => { console.error('BENCHMARK FAILED:', err); try { fss.rmSync(RAW_TMP, { recursive: true, force: true }) } catch {} ; process.exitCode = 1 })
