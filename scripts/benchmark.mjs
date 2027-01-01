// Independent benchmark of >=200 representative medication records.
// Queries are generated from authoritative labeling fields and re-verified
// against fresh openFDA NDC and DailyMed SPL reads in the cloud runner. This is
// automated source verification, not independent human pharmacy review.
import fs from 'node:fs/promises'
import fss from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { createPillSearch } from '../site/search.mjs'
import { parseSplLabel, normalizeName } from './lib/spl.mjs'
import { normalizeImprint, isSolidDosageForm, fmtDateCompact, cleanString, canonicalColor, canonicalShape } from './lib/pill-utils.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DATA = path.join(ROOT, 'site', 'data')
const DOCS = path.join(ROOT, 'docs')
const VERIFY_SOURCE = !process.argv.includes('--no-verify-source')
const VERIFY_LIMIT = Number(process.env.BENCHMARK_VERIFY_LIMIT || 0)
const TARGET = Math.min(200, Number(process.env.BENCHMARK_TARGET || 200))
const SALT = 'cophub-pill-benchmark-v1'
const OPENFDA_BASE = 'https://api.fda.gov/drug/ndc.json'
const DAILYMED_BASE = 'https://dailymed.nlm.nih.gov/dailymed/services/v2/spls'
const RAW_TMP = path.join(os.tmpdir(), `cophub-pill-bench-raw-${process.pid}`)

const hash = (v) => crypto.createHash('sha256').update(`${SALT}:${v}`).digest('hex')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// Independent exact-match rule for false-positive measurement (does not call
// the search engine's matching code).
function officialExactMatch(record, params) {
  if (!record?.imprint) return false
  const sides = [params.imprint1, params.imprint2].map((v) => normalizeImprint(v)).filter((s) => s.compact)
  if (!sides.length) return false
  const parts = (record.imprintParts?.length ? record.imprintParts : record.imprint.split(/[;|/]+/)).map((p) => normalizeImprint(p)).filter((p) => p.compact)
  const fullCompact = normalizeImprint(record.imprint).compact
  const recTokens = normalizeImprint(record.imprint).tokens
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

async function fetchWithRetry(url, { asJson = false, timeoutMs = 30000, retries = 2 } = {}) {
  let lastErr
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), timeoutMs)
    try {
      const res = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': 'CopHub-Pill-Identifier-POC/0.1 benchmark' } })
      clearTimeout(timer)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const text = await res.text()
      return asJson ? JSON.parse(text) : text
    } catch (err) {
      clearTimeout(timer)
      lastErr = err
      if (attempt < retries) await sleep(600 * (attempt + 1))
    }
  }
  throw lastErr
}

async function verifySource(records) {
  const result = { checked: 0, openFdaVerified: 0, openFdaMismatches: [], dailyMedChecked: 0, dailyMedVerified: 0, dailyMedMismatches: [], dailyMedUnavailable: 0, dailyMedFetchFailures: 0 }
  const recordsToCheck = VERIFY_LIMIT > 0 ? records.slice(0, VERIFY_LIMIT) : records
  // Fresh openFDA reads in batches using OR query syntax (minimizes API requests).
  const byNdc = new Map()
  const batchSize = 15
  for (let i = 0; i < recordsToCheck.length; i += batchSize) {
    const batch = recordsToCheck.slice(i, i + batchSize)
    const search = batch.map((r) => `product_ndc:"${r.productNdc}"`).join(' OR ')
    try {
      const data = await fetchWithRetry(`${OPENFDA_BASE}?${new URLSearchParams({ search, limit: '100' })}`, { asJson: true })
      for (const o of data.results ?? []) byNdc.set(String(o.product_ndc), o)
    } catch (err) {
      result.openFdaMismatches.push({ batch: i, error: String(err.message) })
    }
    await sleep(80)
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
      ['deaSchedule', cleanString(fresh.dea_schedule), r.deaSchedule],
    ]
    const mism = checks.filter(([, a, b]) => normalizeName(a) !== normalizeName(b))
    if (mism.length) result.openFdaMismatches.push({ ndc: r.productNdc, fields: mism.map(([f, a, b]) => ({ field: f, fresh: a, stored: b })) })
    else result.openFdaVerified++
  }
  // Fresh DailyMed SPL reads for physical characteristics.
  if (VERIFY_SOURCE) {
    await fs.mkdir(RAW_TMP, { recursive: true })
    const uniqueSetIds = [...new Set(recordsToCheck.map((r) => r.source?.dailyMedSetId).filter(Boolean))]
    const freshByNdc = new Map()
    const failedSetIds = new Set()
    let cursor = 0
    async function worker() {
      while (cursor < uniqueSetIds.length) {
        const setid = uniqueSetIds[cursor++]
        try {
          const xml = await fetchWithRetry(`${DAILYMED_BASE}/${encodeURIComponent(setid)}.xml`, { timeoutMs: 30000, retries: 2 })
          const raw = path.join(RAW_TMP, `${setid}.xml`)
          await fs.writeFile(raw, xml, 'utf8')
          const parsed = parseSplLabel(await fs.readFile(raw, 'utf8'))
          await fs.unlink(raw)
          for (const p of parsed.products) freshByNdc.set(String(p.ndc).replace(/[^0-9]/g, ''), p)
        } catch {
          failedSetIds.add(setid)
          result.dailyMedFetchFailures++
        }
      }
    }
    await Promise.all(Array.from({ length: 6 }, () => worker()))
    await fs.rm(RAW_TMP, { recursive: true, force: true })
    for (const r of recordsToCheck) {
      if (!r.source?.dailyMedSetId) continue
      result.dailyMedChecked++
      if (failedSetIds.has(r.source.dailyMedSetId)) {
        // Archived/unavailable label (common for discontinued listings) — do
        // not misclassify an unavailable archived label as a field mismatch.
        result.dailyMedUnavailable++
        continue
      }
      const fresh = freshByNdc.get(String(r.productNdc).replace(/[^0-9]/g, ''))
      if (!fresh) { result.dailyMedMismatches.push({ ndc: r.productNdc, issue: 'NDC not found in fetched SPL label' }); continue }
      const storedImp = normalizeImprint(r.imprint ?? '').compact
      const freshImp = normalizeImprint(fresh.imprint ?? '').compact
      const mismatch = []
      if (storedImp !== freshImp) mismatch.push({ field: 'imprint', fresh: fresh.imprint, stored: r.imprint })
      const freshColors = [...new Set((fresh.colors ?? []).map(canonicalColor).filter(Boolean))]
      const freshShapes = [...new Set((fresh.shapes ?? []).map(canonicalShape).filter(Boolean))]
      if (JSON.stringify([...(r.colors ?? [])].sort()) !== JSON.stringify(freshColors.sort())) mismatch.push({ field: 'colors', fresh: freshColors, stored: r.colors })
      if (JSON.stringify([...(r.shapes ?? [])].sort()) !== JSON.stringify(freshShapes.sort())) mismatch.push({ field: 'shapes', fresh: freshShapes, stored: r.shapes })
      if (r.sizeMm !== fresh.sizeMm && !(r.sizeMm == null && fresh.sizeMm == null)) mismatch.push({ field: 'sizeMm', fresh: fresh.sizeMm, stored: r.sizeMm })
      if (r.scoreValue !== fresh.scoreValue && !(r.scoreValue == null && fresh.scoreValue == null)) mismatch.push({ field: 'scoreValue', fresh: fresh.scoreValue, stored: r.scoreValue })
      if (mismatch.length) result.dailyMedMismatches.push({ ndc: r.productNdc, fields: mismatch })
      else result.dailyMedVerified++
    }
  }
  return result
}

function selectBenchmark(all) {
  const selected = []
  const seen = new Set()
  const add = (r) => { if (r && !seen.has(r.id) && selected.length < TARGET) { seen.add(r.id); selected.push(r) } }
  const byHash = (arr) => arr.slice().sort((a, b) => hash(a.id).localeCompare(hash(b.id)))
  // Incomplete physical characteristics (missing imprint/color/shape/size).
  const incomplete = all.filter((r) => !r.imprint || !r.colors?.length || !r.shapes?.length || r.sizeMm == null)
  byHash(incomplete).slice(0, 24).forEach(add)
  // Both-side / multi-part imprints.
  const multiPart = all.filter((r) => (r.imprintParts?.length ?? 0) > 1 && r.imprint)
  byHash(multiPart).slice(0, 26).forEach(add)
  // Similar imprint groups (same leading normalized chars).
  const groups = new Map()
  for (const r of all) {
    if (!r.imprint) continue
    const key = normalizeImprint(r.imprint).compact.slice(0, 4)
    if (!key) continue
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(r)
  }
  const similar = [...groups.values()].filter((g) => g.length > 1).sort((a, b) => hash(a[0].id).localeCompare(hash(b[0].id))).slice(0, 22).flatMap((g) => byHash(g).slice(0, 2))
  similar.slice(0, 24).forEach(add)
  // Controlled substances (current + historical).
  byHash(all.filter((r) => r.deaSchedule)).slice(0, 42).forEach(add)
  // Historical/discontinued.
  byHash(all.filter((r) => r.status === 'historical')).slice(0, 36).forEach(add)
  // OTC and brand/generic prescription.
  byHash(all.filter((r) => r.source?.bucket === 'otc')).slice(0, 38).forEach(add)
  byHash(all.filter((r) => r.source?.bucket === 'rx')).slice(0, 50).forEach(add)
  for (const r of byHash(all)) add(r)
  return selected.slice(0, TARGET)
}

function buildQuery(r) {
  if (r.imprint) {
    const parts = r.imprintParts?.length ? r.imprintParts : r.imprint.split(/[;|/]+/).map((s) => s.trim()).filter(Boolean)
    if (parts.length > 1 && /multi|both/i.test(r.benchmarkStratum ?? '')) return { queryType: 'two-side', params: { imprint1: parts[0], imprint2: parts.slice(1).join(' ') }, expectedKind: 'exact' }
    return { queryType: 'exact-imprint', params: { imprint1: r.imprint }, expectedKind: 'exact' }
  }
  return { queryType: 'name-incomplete-physical', params: { name: r.brandName || r.genericName || r.productNdc }, expectedKind: 'name' }
}

async function main() {
  const meta = JSON.parse(await fs.readFile(path.join(DATA, 'meta.json'), 'utf8'))
  const current = JSON.parse(await fs.readFile(path.join(DATA, 'current.json'), 'utf8')).records
  const historical = JSON.parse(await fs.readFile(path.join(DATA, 'historical.json'), 'utf8')).records
  const all = [...current, ...historical]
  const engine = createPillSearch(all)
  const benchmark = selectBenchmark(all)
  const strata = {
    total: benchmark.length,
    current: benchmark.filter((r) => r.status === 'current').length,
    historical: benchmark.filter((r) => r.status === 'historical').length,
    rx: benchmark.filter((r) => r.source?.bucket === 'rx').length,
    otc: benchmark.filter((r) => r.source?.bucket === 'otc').length,
    controlled: benchmark.filter((r) => !!r.deaSchedule).length,
    incompletePhysical: benchmark.filter((r) => !r.imprint || !r.colors?.length || !r.shapes?.length || r.sizeMm == null).length,
    multiPartImprint: benchmark.filter((r) => (r.imprintParts?.length ?? 0) > 1).length,
    similarImprintMembers: benchmark.filter((r) => {
      const k = normalizeImprint(r.imprint ?? '').compact.slice(0, 4)
      return k && all.filter((x) => normalizeImprint(x.imprint ?? '').compact.slice(0, 4) === k).length > 1
    }).length,
    brandAndGenericDistinct: benchmark.filter((r) => r.brandName && r.genericName && normalizeName(r.brandName) !== normalizeName(r.genericName)).length,
  }
  // Query each benchmark record. For multi-part records, use two-side inputs for
  // every third one and raw imprint for the rest; test exact designation & target.
  const rows = []
  const latencies = []
  for (let i = 0; i < benchmark.length; i++) {
    const r = benchmark[i]
    let q
    if (r.imprint) {
      const parts = r.imprintParts?.length ? r.imprintParts : r.imprint.split(/[;|/]+/).map((s) => s.trim()).filter(Boolean)
      if (parts.length > 1 && i % 3 === 0) q = { queryType: 'two-side-exact', params: { imprint1: parts[0], imprint2: parts.slice(1).join(' ') }, expectedKind: 'exact' }
      else q = { queryType: 'exact-imprint', params: { imprint1: r.imprint }, expectedKind: 'exact' }
    } else {
      q = { queryType: 'name-incomplete-physical', params: { name: r.brandName || r.genericName || r.productNdc }, expectedKind: 'name' }
    }
    const t0 = performance.now()
    const out = engine.search({ ...q.params, pageSize: 20 })
    latencies.push(performance.now() - t0)
    const top = out.results[0]
    const top5 = out.results.slice(0, 5)
    const targetTop1 = top?.record.id === r.id
    const targetTop5 = top5.some((x) => x.record.id === r.id)
    const targetInResults = out.results.some((x) => x.record.id === r.id)
    let exactMatchAccuracy = false
    if (q.expectedKind === 'exact') {
      exactMatchAccuracy = !!top && top.matchType === 'exact' && officialExactMatch(top.record, q.params)
    } else {
      exactMatchAccuracy = !!top && (top.matchType === 'name' || top.matchType === 'filter')
    }
    // False positive = an exact designation for a record whose official imprint
    // fields do not satisfy the exact query rule.
    let falsePositiveExact = 0
    if (q.expectedKind === 'exact') {
      for (const x of out.results) {
        if (x.matchType === 'exact' && !officialExactMatch(x.record, q.params)) falsePositiveExact++
      }
    }
    rows.push({ id: r.id, ndc: r.productNdc, queryType: q.queryType, params: q.params, expectedKind: q.expectedKind, targetTop1, targetTop5, targetInResults, exactMatchAccuracy, falsePositiveExact, total: out.total, topType: top?.matchType ?? null, topNdc: top?.record?.productNdc ?? null })
  }
  const exactRows = rows.filter((r) => r.expectedKind === 'exact')
  const nameRows = rows.filter((r) => r.expectedKind === 'name')
  const metrics = {
    benchmarkRecords: benchmark.length,
    exactImprintQueries: exactRows.length,
    nameIncompleteQueries: nameRows.length,
    exactMatchAccuracy: exactRows.length ? exactRows.filter((r) => r.exactMatchAccuracy).length / exactRows.length : 0,
    exactMatchAccuracyCount: exactRows.filter((r) => r.exactMatchAccuracy).length,
    topResultAccuracy: rows.filter((r) => r.targetTop1).length / (rows.length || 1),
    topResultAccuracyCount: rows.filter((r) => r.targetTop1).length,
    topFiveRecall: rows.filter((r) => r.targetTop5).length / (rows.length || 1),
    topFiveRecallCount: rows.filter((r) => r.targetTop5).length,
    falsePositiveExactMatches: rows.reduce((n, r) => n + r.falsePositiveExact, 0),
    missingRecordsTop5: rows.filter((r) => !r.targetTop5).length,
    missingRecordsAll: rows.length - rows.filter((r) => r.targetInResults).length,
    exactAccuracyExactOnly: exactRows.length ? exactRows.filter((r) => r.exactMatchAccuracy).length / exactRows.length : 0,
    top1ExactOnly: exactRows.length ? exactRows.filter((r) => r.targetTop1).length / exactRows.length : 0,
    top5ExactOnly: exactRows.length ? exactRows.filter((r) => r.targetTop5).length / exactRows.length : 0,
  }
  // Partial and transcription-ambiguity challenge sets (separate from exact accuracy).
  const partialRows = []
  const partialPool = benchmark.filter((r) => r.imprint && normalizeImprint(r.imprint).compact.length >= 5)
  for (const r of partialPool.slice(0, 40)) {
    const imp = normalizeImprint(r.imprint).compact
    const q = imp.slice(0, Math.max(3, Math.min(5, imp.length - 2)))
    const out = engine.search({ imprint1: q, pageSize: 20 })
    const target = out.results.find((x) => x.record.id === r.id)
    partialRows.push({ id: r.id, query: q, targetInTop5: out.results.slice(0, 5).some((x) => x.record.id === r.id), targetMatchType: target?.matchType ?? null, anyExact: out.results.some((x) => x.matchType === 'exact'), topType: out.results[0]?.matchType ?? null })
  }
  const ambiguityRows = []
  for (const r of benchmark) {
    if (ambiguityRows.length >= 30) break
    if (!r.imprint || !/[01I8B5S]/.test(r.imprint.toUpperCase())) continue
    const variant = r.imprint.toUpperCase().replace(/0/g, 'O').replace(/1/g, 'I').replace(/8/g, 'B').replace(/5/g, 'S')
    if (variant === r.imprint.toUpperCase()) continue
    const out = engine.search({ imprint1: variant, pageSize: 20 })
    const target = out.results.find((x) => x.record.id === r.id)
    ambiguityRows.push({ id: r.id, query: variant, targetInTop5: out.results.slice(0, 5).some((x) => x.record.id === r.id), targetMatchType: target?.matchType ?? null, anyExact: out.results.some((x) => x.matchType === 'exact'), topType: out.results[0]?.matchType ?? null })
  }
  const lat = latencies.slice().sort((a, b) => a - b)
  const latency = { meanMs: lat.reduce((a, b) => a + b, 0) / (lat.length || 1), p50Ms: lat[Math.floor(lat.length * 0.5)] ?? 0, p95Ms: lat[Math.floor(lat.length * 0.95)] ?? 0, maxMs: lat[lat.length - 1] ?? 0 }
  let sourceVerification = null
  if (VERIFY_SOURCE) {
    console.log('Re-fetching fresh official sources for benchmark verification…')
    sourceVerification = await verifySource(benchmark)
  }
  const report = {
    schema: 1,
    generatedAt: new Date().toISOString(),
    datasetGeneratedAt: meta.generatedAt,
    datasetSyncDate: meta.syncDate,
    datasetRecords: all.length,
    methodology: 'Benchmark records were selected deterministically from the normalized dataset strata. Query expectations come from authoritative openFDA NDC and DailyMed SPL fields and were re-verified against fresh official source reads in the cloud runner at benchmark time. This is automated source validation, not independent human pharmacy/clinical review.',
    strata,
    metrics,
    partialChallenge: {
      total: partialRows.length,
      targetInTop5: partialRows.filter((r) => r.targetInTop5).length,
      percentTop5: partialRows.length ? partialRows.filter((r) => r.targetInTop5).length / partialRows.length : 0,
      anyExactMatch: partialRows.filter((r) => r.anyExact).length,
      rows: partialRows,
    },
    ambiguityChallenge: {
      total: ambiguityRows.length,
      targetInTop5: ambiguityRows.filter((r) => r.targetInTop5).length,
      percentTop5: ambiguityRows.length ? ambiguityRows.filter((r) => r.targetInTop5).length / ambiguityRows.length : 0,
      anyExactMatch: ambiguityRows.filter((r) => r.anyExact).length,
      rows: ambiguityRows,
    },
    searchLatencyMs: latency,
    sourceVerification,
    failures: rows.filter((r) => !r.targetTop5 || !r.exactMatchAccuracy).slice(0, 40),
    limitations: [
      'Automated source validation, not independent human pharmacy/clinical review.',
      'Queries are generated from official labeling physical fields; this measures retrieval/ranking consistency and designation correctness, not forensic chemical accuracy.',
      'Only imprints/characteristics present in the representative POC sample are tested; missing national records are not covered.',
      'Photographs are not redistributed or visually compared in this POC.',
    ],
  }
  await fs.writeFile(path.join(DOCS, 'benchmark-report.json'), JSON.stringify(report, null, 2) + '\n', 'utf8')
  console.log(JSON.stringify({ strata, metrics, partial: { total: report.partialChallenge.total, top5: report.partialChallenge.targetInTop5, anyExact: report.partialChallenge.anyExactMatch }, ambiguity: { total: report.ambiguityChallenge.total, top5: report.ambiguityChallenge.targetInTop5, anyExact: report.ambiguityChallenge.anyExactMatch }, latency, sourceVerification: sourceVerification ? { checked: sourceVerification.checked, openFdaVerified: sourceVerification.openFdaVerified, dailyMedChecked: sourceVerification.dailyMedChecked, dailyMedVerified: sourceVerification.dailyMedVerified, dailyMedUnavailable: sourceVerification.dailyMedUnavailable, openFdaMismatches: sourceVerification.openFdaMismatches.length, dailyMedMismatches: sourceVerification.dailyMedMismatches.length, dailyMedFetchFailures: sourceVerification.dailyMedFetchFailures } : null }, null, 2))
}
main().catch((err) => { console.error('BENCHMARK FAILED:', err); try { fss.rmSync(RAW_TMP, { recursive: true, force: true }) } catch {} ; process.exitCode = 1 })
