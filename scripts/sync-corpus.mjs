// Full-corpus, incremental, resumable cloud sync for the CopHub Pill Identifier POC.
// - Enumerates the complete eligible US finished human oral solid-dose NDC population
//   from the official openFDA NDC export in the CI runner temp directory.
// - Fetches DailyMed SPL XML only for the SPL SET IDs needed by that population,
//   in resumable batches with a durable normalized cache (pipeline/state).
// - Raw XML is written to runner temp storage, parsed, and deleted immediately.
// - Classifies active ingredients independently against 21 CFR Part 1308 (eCFR)
//   and Kansas schedules (Kansas Revisor), separately from labeler-reported fields.
// - Resolves source formatting/naming variances where authoritative evidence permits
//   and retains unresolved conflicts explicitly.
// - Validates and atomically publishes compact dictionary-coded JSON + metadata.
import fs from 'node:fs/promises'
import fss from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import zlib from 'node:zlib'
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { parseSplLabel, normalizeName } from './lib/spl.mjs'
import {
  isSolidDosageForm, isEligibleSolidOral, cleanString, normalizeImprint, canonicalColor, canonicalShape,
  scoringLabel, ndcDigits, fmtDateCompact,
} from './lib/pill-utils.mjs'
import { validateDataset, computeStats } from './lib/validate.mjs'
import { fetchOfficialControlledSources, buildControlledSources, classifyControlled, parseStrength, canonicalStrength } from './lib/controlled.mjs'
import { encodeRecords } from '../site/codec.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const OUT = path.join(ROOT, 'site', 'data')
const STATE = path.join(ROOT, 'pipeline', 'state')
const CACHE_FILE = path.join(STATE, 'spl-cache.json.gz')
const DOCS = path.join(ROOT, 'docs')
const RUN_AT = new Date()
const NOW_ISO = RUN_AT.toISOString()
const TODAY = NOW_ISO.slice(0, 10)
const TODAY_COMPACT = TODAY.replace(/-/g, '')
const MAX_FETCH = Math.max(0, Number(process.env.PILL_FETCH_LIMIT ?? 4000))
const CONCURRENCY = Math.max(1, Math.min(12, Number(process.env.PILL_CONCURRENCY || 8)))
const REFRESH_DAYS = Math.max(1, Number(process.env.PILL_REFRESH_DAYS || 30))
const MAX_ATTEMPTS = Number(process.env.PILL_MAX_ATTEMPTS || 5)
const CHECKPOINT_EVERY = Math.max(25, Number(process.env.PILL_CHECKPOINT_EVERY || 200))
const FETCH_ONLY = process.env.PILL_FETCH_ONLY === '1'
const SHARD_INDEX = process.env.PILL_SHARD_INDEX != null && process.env.PILL_SHARD_INDEX !== '' ? Number(process.env.PILL_SHARD_INDEX) : null
const SHARD_COUNT = Math.max(1, Number(process.env.PILL_SHARD_COUNT || 1))
const HTTP_TIMEOUT_MS = Number(process.env.PILL_HTTP_TIMEOUT_MS || 30000)
const RAW_TMP = path.join(os.tmpdir(), `cophub-pill-corpus-raw-${process.pid}`)
const OPENFDA_BASE = 'https://api.fda.gov/drug/ndc.json'
const DAILYMED_BASE = 'https://dailymed.nlm.nih.gov/dailymed/services/v2/spls'
const HUMAN_TYPES = new Set(['HUMAN PRESCRIPTION DRUG', 'HUMAN OTC DRUG'])

const stats = {
  startedAt: NOW_ISO,
  openFdaDownloadBytes: 0,
  openFdaExportRecords: 0,
  apiRequests: 0,
  openFdaRequests: 0,
  dailyMedRequests: 0,
  dailyMedBytes: 0,
  setidsAttempted: 0,
  setidsSucceeded: 0,
  setidsFailed: 0,
  rawFilesWritten: 0,
  rawFilesDeleted: 0,
  failures: [],
  refreshFailures: 0,
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
function log(...args) { console.log(new Date().toISOString(), ...args) }
function incFailure(label, err) {
  const msg = `${label}: ${String(err?.message ?? err)}`
  if (stats.failures.length < 100) stats.failures.push(msg)
  log('WARN', msg)
}

async function writeAtomic(filePath, data) {
  await fs.mkdir(path.dirname(filePath), { recursive: true })
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`
  await fs.writeFile(tmp, data)
  await fs.rename(tmp, filePath)
}

async function fetchWithRetry(url, { as = 'text', timeoutMs = HTTP_TIMEOUT_MS, retries = 3, label = url, count = true, retry404 = false } = {}) {
  let lastErr = null
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), timeoutMs)
    try {
      if (count) stats.apiRequests++
      const res = await fetch(url, {
        signal: ctrl.signal,
        headers: {
          'User-Agent': 'CopHub-Pill-Identifier-POC/0.3 (public-data reference; cloud sync)',
          Accept: as === 'buffer' ? '*/*' : 'application/json, application/xml, text/xml, text/html;q=0.9, */*;q=0.1',
        },
      })
      clearTimeout(timer)
      if (res.status === 404) {
        // One short retry only: archived labels legitimately return 404 and should not stall a batch.
        if (retry404 && attempt < 1) { await sleep(500); continue }
        return { ok: false, status: 404, notFound: true }
      }
      if (!res.ok) {
        const retryAfter = Number(res.headers.get('retry-after') || 0)
        if ((res.status === 429 || res.status >= 500) && attempt < retries) {
          await sleep(Math.min(10000, Math.max(600, retryAfter * 1000) + attempt * 1000))
          continue
        }
        throw new Error(`HTTP ${res.status}`)
      }
      if (as === 'buffer') return { ok: true, buffer: Buffer.from(await res.arrayBuffer()) }
      const text = await res.text()
      if (as === 'json') return { ok: true, data: JSON.parse(text), text }
      return { ok: true, text }
    } catch (err) {
      clearTimeout(timer)
      lastErr = err
      if (attempt < retries) await sleep(800 * (attempt + 1))
    }
  }
  throw new Error(`${label}: ${lastErr?.message ?? 'request failed'}`)
}

function getSplSetId(o) {
  const v = o?.openfda?.spl_set_id
  return cleanString(Array.isArray(v) ? v[0] : v)
}
function getRxcui(o) {
  const v = o?.openfda?.rxcui
  return cleanString(Array.isArray(v) ? v[0] : v)
}

// ---------------------------------------------------------------------------
// 1. Incremental DailyMed SPL cache
// ---------------------------------------------------------------------------
async function loadCache() {
  try {
    const raw = await fs.readFile(CACHE_FILE)
    const data = JSON.parse(zlib.gunzipSync(raw).toString('utf8'))
    if (!data || typeof data.labels !== 'object') throw new Error('bad cache shape')
    data.schema = data.schema || 1
    return data
  } catch (err) {
    if (err.code !== 'ENOENT') log('WARN cache unreadable; starting a new cache:', err.message)
    return { schema: 1, createdAt: NOW_ISO, labels: {} }
  }
}
async function saveCache(cache) {
  cache.updatedAt = new Date().toISOString()
  const text = JSON.stringify(cache)
  await writeAtomic(CACHE_FILE, zlib.gzipSync(Buffer.from(text), { level: 6 }))
}
// Optional mid-run checkpoint commit so a killed/timed-out runner loses at most
// PILL_COMMIT_EVERY labels. Safe because the workflow is the only writer to the branch.
async function commitCheckpoint(cache) {
  if (process.env.PILL_AUTOCOMMIT_CHECKPOINT !== '1') return
  try {
    await saveCache(cache)
    const branch = process.env.GITHUB_REF_NAME || 'main'
    execFileSync('git', ['config', 'user.name', 'CopHub POC Sync Bot'], { stdio: 'ignore' })
    execFileSync('git', ['config', 'user.email', 'actions@users.noreply.github.com'], { stdio: 'ignore' })
    execFileSync('git', ['add', 'pipeline/state/spl-cache.json.gz'], { stdio: 'ignore' })
    try { execFileSync('git', ['diff', '--cached', '--quiet'], { stdio: 'ignore' }) ; return } catch {}
    execFileSync('git', ['commit', '-m', 'chore(state): persist Pill POC fetch checkpoint [skip ci]'], { stdio: 'ignore' })
    execFileSync('git', ['push', 'origin', 'HEAD:' + branch], { stdio: 'ignore' })
    log('checkpoint commit persisted to branch', branch)
  } catch (err) { log('WARN auto checkpoint commit failed (local cache still saved):', String(err.message || err)) }
}

function summarizeLabel(parsed) {
  return {
    fetchedAt: Date.now(),
    publishedDate: parsed.publishedDate ?? null,
    mediaRefs: [...new Set(parsed.mediaRefs ?? [])].slice(0, 20),
    products: (parsed.products ?? []).map((p) => ({
      ndc: p.ndc,
      brandName: p.brandName ?? null,
      genericName: p.genericName ?? null,
      dosageForm: p.dosageForm ?? null,
      activeIngredients: (p.activeIngredients ?? []).slice(0, 12),
      imprint: p.imprint ?? null,
      colors: (p.colors ?? []).slice(0, 10),
      shapes: (p.shapes ?? []).slice(0, 10),
      sizeMm: p.sizeMm ?? null,
      scoreValue: p.scoreValue ?? null,
    })),
  }
}

async function fetchSplBatch(cache, dueSetIds, { autocommit = true } = {}) {
  const list = dueSetIds.slice(0, MAX_FETCH > 0 ? MAX_FETCH : dueSetIds.length)
  let cursor = 0
  let completed = 0
  const commitEvery = Math.max(100, Number(process.env.PILL_COMMIT_EVERY || 2000))
  const start = Date.now()
  const totalBytesStart = stats.dailyMedBytes
  async function worker() {
    while (cursor < list.length) {
      const setid = list[cursor++]
      stats.setidsAttempted++
      const url = `${DAILYMED_BASE}/${encodeURIComponent(setid)}.xml`
      let rawPath = null
      try {
        stats.dailyMedRequests++
        const r = await fetchWithRetry(url, { label: `DailyMed ${setid}`, retries: 3, retry404: true })
        if (!r.ok) throw new Error(r.notFound ? '404 archived/unavailable' : 'empty response')
        stats.dailyMedBytes += Buffer.byteLength(r.text)
        // Raw SPL XML exists only in the runner temp directory and is deleted immediately.
        rawPath = path.join(RAW_TMP, `${setid}.xml`)
        await fs.writeFile(rawPath, r.text, 'utf8')
        stats.rawFilesWritten++
        const xml = await fs.readFile(rawPath, 'utf8')
        const parsed = parseSplLabel(xml)
        await fs.unlink(rawPath)
        stats.rawFilesDeleted++
        rawPath = null
        cache.labels[setid] = summarizeLabel(parsed)
        stats.setidsSucceeded++
      } catch (err) {
        stats.setidsFailed++
        stats.refreshFailures++
        const prev = cache.labels[setid]
        const attempts = (prev?.failures ?? 0) + 1
        const failure = { code: /404/.test(String(err.message)) ? '404' : /abort|timeout/i.test(String(err.message)) ? 'timeout' : 'fetch_or_parse', message: String(err.message).slice(0, 200), attempts, lastAttemptAt: Date.now() }
        if (prev?.products?.length) cache.labels[setid] = { ...prev, failures: attempts, lastError: failure }
        else cache.labels[setid] = { fetchedAt: Date.now(), failures: attempts, lastError: failure, products: [] }
        incFailure(`DailyMed ${setid}`, err)
      } finally {
        if (rawPath) { try { await fs.unlink(rawPath); stats.rawFilesDeleted++ } catch {} }
      }
      completed++
      if (completed % CHECKPOINT_EVERY === 0) {
        await saveCache(cache)
        if (autocommit && completed % commitEvery === 0) await commitCheckpoint(cache)
        const elapsed = (Date.now() - start) / 1000
        const mb = (stats.dailyMedBytes - totalBytesStart) / 1048576
        log(`DailyMed progress ${completed}/${list.length} (${((completed / list.length) * 100).toFixed(1)}%) · ${mb.toFixed(1)} MB · ${(completed / Math.max(0.1, elapsed)).toFixed(1)} labels/s · failures ${stats.setidsFailed} · RSS ${(process.memoryUsage().rss / 1048576).toFixed(0)} MB`)
      }
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()))
  await saveCache(cache)
  log(`DailyMed batch complete: ${completed} attempted, ${stats.setidsSucceeded} ok, ${stats.setidsFailed} failed, ${((Date.now() - start) / 1000).toFixed(1)}s, ${((stats.dailyMedBytes - totalBytesStart) / 1048576).toFixed(1)} MB XML`)
}

function cacheEntryUsable(entry) {
  return !!(entry && Array.isArray(entry.products) && entry.products.length > 0)
}
function isEmptyLabelEntry(entry) {
  return !!(entry && !entry.lastError && Array.isArray(entry.products) && entry.products.length === 0)
}
function retryDue(entry, nowMs) {
  if (isEmptyLabelEntry(entry)) return false
  const attempts = entry?.lastError?.attempts ?? entry?.failures ?? 0
  if (!attempts) return true
  const backoffDays = Math.min(30, Math.pow(2, attempts - 1))
  const last = entry?.lastError?.lastAttemptAt ?? entry?.fetchedAt ?? 0
  return nowMs - last >= backoffDays * 86400000
}
function entryDue(entry, nowMs, staleBeforeMs) {
  if (!entry) return true
  if (isEmptyLabelEntry(entry)) return (entry.fetchedAt ?? 0) < staleBeforeMs
  if (cacheEntryUsable(entry)) {
    // A previously successful label with a recent failed refresh is retried on the normal backoff.
    if (entry.lastError && (entry.lastError.lastAttemptAt ?? 0) > (entry.fetchedAt ?? 0)) {
      return retryDue(entry, nowMs) && (entry.fetchedAt ?? 0) < staleBeforeMs
    }
    return (entry.fetchedAt ?? 0) < staleBeforeMs
  }
  return retryDue(entry, nowMs)
}

// ---------------------------------------------------------------------------
// 2. openFDA NDC export (cloud temp only)
// ---------------------------------------------------------------------------
async function loadOpenFdaExport() {
  const idx = await fetchWithRetry('https://api.fda.gov/download.json', { as: 'json', label: 'openFDA download index', retries: 2 })
  stats.openFdaRequests++
  const ndc = idx.data?.results?.drug?.ndc
  if (!ndc?.partitions?.length) throw new Error('openFDA NDC export partition metadata not found')
  const all = []
  let i = 0
  for (const part of ndc.partitions) {
    const zipPath = path.join(RAW_TMP, `ndc-part-${i}.zip`)
    const outDir = path.join(RAW_TMP, `ndc-part-${i}`)
    await fs.mkdir(outDir, { recursive: true })
    stats.openFdaRequests++
    const r = await fetchWithRetry(part.file, { as: 'buffer', label: `openFDA NDC export partition ${i + 1}`, timeoutMs: 120000, retries: 3 })
    if (!r.ok) throw new Error(`openFDA export partition ${i + 1} unavailable`)
    stats.openFdaDownloadBytes += r.buffer.length
    await fs.writeFile(zipPath, r.buffer)
    execFileSync('unzip', ['-o', '-q', zipPath, '-d', outDir])
    await fs.unlink(zipPath)
    for (const name of await fs.readdir(outDir)) {
      const file = path.join(outDir, name)
      const stat = await fs.stat(file)
      if (!stat.isFile()) continue
      const json = JSON.parse(await fs.readFile(file, 'utf8'))
      for (const rec of json.results ?? []) all.push(rec)
    }
    await fs.rm(outDir, { recursive: true, force: true })
    i++
  }
  stats.openFdaExportRecords = all.length
  return { records: all, exportDate: ndc.export_date ?? TODAY, partitions: ndc.partitions.length, totalRecordsReported: ndc.total_records ?? ndc.partitions.reduce((n, p) => n + (Number(p.records) || 0), 0) }
}

function selectPopulation(allRecords) {
  const finishedHuman = []
  let humanRecords = 0
  for (const r of allRecords) {
    if (!HUMAN_TYPES.has(String(r.product_type ?? '').trim().toUpperCase())) continue
    humanRecords++
    if (r.finished !== true) continue
    if (!isEligibleSolidOral(r.dosage_form, r.route)) continue
    finishedHuman.push(r)
  }
  // Deduplicate product NDC listings deterministically. A duplicate product NDC
  // is one NDC listing, not multiple unique pill appearances.
  const byNdc = new Map()
  let duplicateListings = 0
  for (const r of finishedHuman) {
    const ndc = cleanString(r.product_ndc)
    if (!ndc) continue
    const cur = byNdc.get(ndc)
    if (!cur) { byNdc.set(ndc, r); continue }
    duplicateListings++
    const score = (x) => (x.marketing_end_date ? 0 : 100) + (getSplSetId(x) ? 10 : 0) + (x.listing_expiration_date ?? '').localeCompare('')
    if (score(r) > score(cur)) {
      // Merge packaging from both listings; selected record carries the fuller active listing.
      const merged = { ...r, packaging: [...(r.packaging ?? []), ...(cur.packaging ?? [])] }
      byNdc.set(ndc, merged)
    } else {
      cur.packaging = [...(cur.packaging ?? []), ...(r.packaging ?? [])]
    }
  }
  const selected = [...byNdc.values()]
  const setids = new Set()
  let withSetid = 0
  let ended = 0
  let futureEnd = 0
  let currentNoEnd = 0
  for (const r of selected) {
    const sid = getSplSetId(r)
    if (sid) { withSetid++; setids.add(sid) }
    const end = String(r.marketing_end_date ?? '').replace(/[^0-9]/g, '')
    if (!end) currentNoEnd++
    else if (end.slice(0, 8) <= TODAY_COMPACT) ended++
    else futureEnd++
  }
  const population = {
    exportDate: null,
    totalOpenFdaNdcRecords: allRecords.length,
    humanPrescriptionAndOtcRecords: humanRecords,
    finishedHumanOralSolidListings: finishedHuman.length,
    duplicateProductNdcListingsDeduped: duplicateListings,
    uniqueEligibleProductNdcs: selected.length,
    eligibleWithSplSetId: withSetid,
    eligibleWithoutSplSetId: selected.length - withSetid,
    uniqueRequiredSplSetIds: setids.size,
    currentListingsNoEndDate: currentNoEnd,
    listingsWithFutureEndDate: futureEnd,
    historicalEndedListings: ended,
  }
  return { selected, setids, population }
}

// ---------------------------------------------------------------------------
// 3. Record building, conflict resolution and independent classification
// ---------------------------------------------------------------------------
function splitImprint(imprint) {
  if (!imprint) return []
  return String(imprint).split(/[;|/]+/).map((s) => s.trim()).filter(Boolean)
}
function tokensOf(s) { return normalizeName(s).split(' ').filter(Boolean) }
function tokenSubset(a, b) {
  if (!a.length || !b.length) return false
  const bset = new Set(b)
  return a.every((t) => bset.has(t))
}
function nameVariant(a, b) {
  const ta = tokensOf(a), tb = tokensOf(b)
  if (!ta.length || !tb.length) return false
  return tokenSubset(ta, tb) || tokenSubset(tb, ta)
}
function localUnit(u) {
  u = String(u ?? '').toLowerCase()
  if (/^(mg|milligram)/.test(u)) return 'mg'
  if (/^(mcg|ug|microgram)/.test(u)) return 'mcg'
  if (/^(g|gm|gram)/.test(u)) return 'g'
  if (/^(ml|milliliter)/.test(u)) return 'ml'
  return u
}
function canonIngredient(x) {
  const p = parseStrength(x.strength)
  if (!p) return { name: normalizeName(x.name), strength: canonicalStrength(x.strength), parsed: null }
  return { name: normalizeName(x.name), strength: canonicalStrength(x.strength), parsed: p }
}
function sameStrengthFuzzy(a, b) {
  const pa = a.parsed, pb = b.parsed
  if (!pa || !pb) return a.strength === b.strength
  if (localUnit(pa.unit) !== localUnit(pb.unit)) return false
  if (Math.abs(pa.amount - pb.amount) > 1e-9) return false
  if ((pa.denAmount == null) !== (pb.denAmount == null)) return false
  if (pa.denAmount != null) {
    if (Math.abs(pa.denAmount - pb.denAmount) > 1e-9) return false
    const ua = localUnit(pa.denUnit || ''), ub = localUnit(pb.denUnit || '')
    if (ua && ub && ua !== ub) return false
  }
  return true
}
function ingredientArraysEquivalent(openArr, splArr) {
  if (!openArr.length || !splArr.length) return { equal: false, splSubset: false }
  const open = openArr.map(canonIngredient)
  const spl = splArr.map(canonIngredient)
  const matchedOpen = new Set()
  let allSplMatched = true
  for (const s of spl) {
    const idx = open.findIndex((o, i) => !matchedOpen.has(i) && o.name === s.name && sameStrengthFuzzy(o, s))
    if (idx >= 0) matchedOpen.add(idx)
    else {
      // SPL parser may omit a denominator unit that is present in openFDA, or omit a
      // trailing component of a multi-ingredient product; those are detected separately.
      allSplMatched = false
    }
  }
  return { equal: allSplMatched && matchedOpen.size === open.length && spl.length === open.length, splSubset: allSplMatched }
}

function buildRecord(o, spl, prev, nowIso, controlled, controlledMeta, exportDate) {
  const ndc = cleanString(o.product_ndc)
  const id = `ndc:${ndc}`
  const setid = getSplSetId(o)
  const rxcui = getRxcui(o)
  const brandName = cleanString(o.brand_name) || spl?.brandName || null
  const genericName = cleanString(o.generic_name) || spl?.genericName || null
  const labelerName = cleanString(o.labeler_name) || cleanString(Array.isArray(o.openfda?.manufacturer_name) ? o.openfda.manufacturer_name[0] : o.openfda?.manufacturer_name) || null
  const openIngredients = (o.active_ingredients ?? []).map((x) => ({ name: cleanString(x.name), strength: cleanString(x.strength) })).filter((x) => x.name)
  const splIngredients = (spl?.activeIngredients ?? []).map((x) => ({ name: cleanString(x.name), strength: cleanString(x.strength) })).filter((x) => x.name)
  const activeIngredients = openIngredients.length ? openIngredients : splIngredients
  const strength = activeIngredients.length
    ? activeIngredients.map((x) => [x.name, x.strength].filter(Boolean).join(' ')).join(' + ')
    : cleanString(o.strength) || null
  const dosageForm = cleanString(o.dosage_form) || spl?.dosageForm || null
  const colors = [...new Set((spl?.colors ?? []).map(canonicalColor).filter(Boolean))]
  const shapes = [...new Set((spl?.shapes ?? []).map(canonicalShape).filter(Boolean))]
  const imprint = cleanString(spl?.imprint)
  const imprintNorm = imprint ? normalizeImprint(imprint) : { raw: '', compact: '', tokens: [] }
  const scoreValue = spl?.scoreValue ?? null
  const sizeMm = spl?.sizeMm ?? null
  const deaSchedule = cleanString(o.dea_schedule)?.toUpperCase() || null
  const marketingEndDate = fmtDateCompact(o.marketing_end_date)
  const marketingStartDate = fmtDateCompact(o.marketing_start_date)
  const listingExpirationDate = fmtDateCompact(o.listing_expiration_date)
  const isHistorical = !!(marketingEndDate && marketingEndDate <= TODAY)
  const productType = cleanString(o.product_type)
  const prescriptionStatus = productType?.toUpperCase().includes('OTC') ? 'OTC'
    : productType?.toUpperCase().includes('PRESCRIPTION') ? 'Prescription' : null

  // Source discrepancies: retain every true discrepancy; resolve only when the
  // evidence shows naming/formatting/completeness variance.
  const conflicts = []
  const sourceVariances = []
  const addConflict = (c) => conflicts.push(c)
  const addVariance = (v) => sourceVariances.push(v)
  if (spl) {
    if (brandName && spl.brandName && normalizeName(brandName) !== normalizeName(spl.brandName)) {
      if (nameVariant(brandName, spl.brandName)) addVariance({ field: 'brandName', openFda: brandName, dailyMed: spl.brandName, resolution: 'openfda_primary_brand_name', note: 'OpenFDA NDC brand name is the fuller listing name; DailyMed SPL product name is a shorter/variant form. Both values retained; OpenFDA is primary.' })
      else addConflict({ field: 'brandName', openFda: brandName, dailyMed: spl.brandName, note: 'OpenFDA NDC and DailyMed SPL brand names differ; unresolved and both retained.' })
    }
    if (genericName && spl.genericName && normalizeName(genericName) !== normalizeName(spl.genericName)) {
      if (nameVariant(genericName, spl.genericName)) addVariance({ field: 'genericName', openFda: genericName, dailyMed: spl.genericName, resolution: 'openfda_primary_generic_name', note: 'OpenFDA NDC generic name is the fuller listing name; DailyMed SPL name is a variant. Both retained; OpenFDA is primary.' })
      else addConflict({ field: 'genericName', openFda: genericName, dailyMed: spl.genericName, note: 'OpenFDA NDC and DailyMed SPL generic names differ; unresolved and both retained.' })
    }
    const f1 = normalizeName(dosageForm), f2 = normalizeName(spl.dosageForm)
    if (f2 && f1 !== f2) {
      if (f1.includes(f2) || f2.includes(f1) || nameVariant(dosageForm, spl.dosageForm)) addVariance({ field: 'dosageForm', openFda: dosageForm, dailyMed: spl.dosageForm, resolution: 'openfda_primary_dosage_form', note: 'Dosage-form descriptions differ only by qualifier/granularity; OpenFDA listing form retained as primary.' })
      else addConflict({ field: 'dosageForm', openFda: dosageForm, dailyMed: spl.dosageForm, note: 'OpenFDA NDC and DailyMed SPL dosage forms differ; unresolved and both retained.' })
    }
    if (openIngredients.length && splIngredients.length) {
      const rawOpen = openIngredients.map((x) => `${normalizeName(x.name)} ${String(x.strength ?? '').toLowerCase().replace(/\s+/g, '')}`).sort().join('|')
      const rawSpl = splIngredients.map((x) => `${normalizeName(x.name)} ${String(x.strength ?? '').toLowerCase().replace(/\s+/g, '')}`).sort().join('|')
      if (rawOpen !== rawSpl) {
        const eq = ingredientArraysEquivalent(openIngredients, splIngredients)
        const openCanon = openIngredients.map((x) => `${normalizeName(x.name)} ${canonicalStrength(x.strength)}`).sort().join(' | ')
        const splCanon = splIngredients.map((x) => `${normalizeName(x.name)} ${canonicalStrength(x.strength)}`).sort().join(' | ')
        const splText = splIngredients.map((x) => `${x.name} ${x.strength ?? ''}`.trim()).join(' + ')
        if (eq.equal || openCanon === splCanon) addVariance({ field: 'strength', openFda: strength, dailyMed: splText, resolution: 'numeric_format_normalized', note: 'Strength/ingredient differences were numeric formatting or implied denominator-unit notation only; canonical values match.' })
        else if (eq.splSubset) addVariance({ field: 'strength', openFda: strength, dailyMed: splText, resolution: 'openfda_complete_ingredient_list', note: 'DailyMed SPL product entry lists a subset of active ingredients/strength; OpenFDA NDC combination listing is complete and canonical numeric formatting is applied.' })
        else addConflict({ field: 'strength', openFda: strength, dailyMed: splText, note: 'OpenFDA NDC and DailyMed SPL active ingredient/strength values differ; unresolved and both retained.' })
      }
    }
  }

  // Independent controlled-substance classification from official sources.
  const clipped = classifyControlled(activeIngredients, { ...controlled, dosageForm })
  const basisFor = (c) => {
    if (!c.schedule) return null
    const ing = c.matchedIngredients?.map((m) => m.ingredient).filter(Boolean).join(', ')
    return `${c.rule || ''}${ing ? `; matched active ingredient: ${ing}` : ''}`.trim()
  }
  const federalSchedule = clipped.federal.schedule
  const kansasSchedule = clipped.kansas.schedule
  let agreement
  if (deaSchedule && federalSchedule) agreement = deaSchedule === federalSchedule ? 'agree' : 'conflict'
  else if (deaSchedule && !federalSchedule) agreement = 'labeler_reported_unmatched'
  else if (!deaSchedule && federalSchedule) agreement = 'labeler_missing'
  else agreement = 'both_not_listed'

  const flags = []
  if (!imprint) flags.push('missing_imprint')
  if (!colors.length) flags.push('missing_color')
  if (!shapes.length) flags.push('missing_shape')
  if (sizeMm == null) flags.push('missing_size')
  if (!strength) flags.push('missing_strength')
  if (!imprint && !colors.length && !shapes.length && sizeMm == null) flags.push('missing_physical_characteristics')
  if (!spl) flags.push('no_dailymed_physical_characteristics')
  if (isHistorical) flags.push('historical_record')
  if (conflicts.length) flags.push('conflicting_sources')
  if (agreement === 'conflict') flags.push('controlled_schedule_conflict')
  if (agreement === 'labeler_reported_unmatched') flags.push('labeler_schedule_unmatched')

  const packaging = (o.packaging ?? []).map((p) => ({
    packageNdc: cleanString(p.package_ndc),
    description: cleanString(p.description),
    marketingStartDate: fmtDateCompact(p.marketing_start_date),
    marketingEndDate: fmtDateCompact(p.marketing_end_date),
  })).filter((p) => p.packageNdc)
  const packageNdcs = [...new Set(packaging.map((p) => p.packageNdc))]
  const mediaRefs = [...new Set(spl?.mediaRefs ?? [])]
  const bucket = isHistorical ? 'historical' : (federalSchedule || deaSchedule) ? 'controlled' : prescriptionStatus === 'OTC' ? 'otc' : 'rx'
  const source = {
    openFdaNdcUrl: `${OPENFDA_BASE}?search=product_ndc:%22${encodeURIComponent(ndc)}%22`,
    openFdaApi: 'https://open.fda.gov/apis/drug/ndc/',
    openFdaExportDate: exportDate,
    dailyMedSetId: setid,
    dailyMedLabelUrl: setid ? `https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=${encodeURIComponent(setid)}` : null,
    dailyMedMediaApiUrl: setid ? `${DAILYMED_BASE}/${encodeURIComponent(setid)}/media.json` : null,
    rxNormUrl: rxcui ? `https://mor.nlm.nih.gov/RxNav/search?searchBy=RXCUI&searchTerm=${encodeURIComponent(rxcui)}` : null,
    deaScheduleUrl: 'https://www.ecfr.gov/current/title-21/chapter-II/part-1308',
    federalScheduleUrl: 'https://www.ecfr.gov/current/title-21/part-1308',
    kansasScheduleUrl: 'https://www.ksrevisor.org/statutes/chapters/ch65/',
    sourcePublishedDate: spl?.effectiveDate ?? null,
    sourceRetrievedAt: nowIso,
    bucket,
  }
  return {
    id,
    productNdc: ndc,
    packageNdcs,
    brandName,
    genericName,
    labelerName,
    activeIngredients: activeIngredients.length ? activeIngredients : splIngredients,
    strength,
    dosageForm,
    route: Array.isArray(o.route) ? o.route : o.route ? [o.route] : [],
    productType,
    prescriptionStatus,
    marketingCategory: cleanString(o.marketing_category),
    marketingStatus: isHistorical ? 'Historical / discontinued' : 'Current',
    status: isHistorical ? 'historical' : 'current',
    historical: isHistorical,
    marketingStartDate,
    marketingEndDate,
    listingExpirationDate,
    imprint: imprint || null,
    imprintParts: splitImprint(imprint),
    imprintCompact: imprintNorm.compact,
    imprintTokens: imprintNorm.tokens,
    colors,
    shapes,
    sizeMm,
    scoreValue,
    scoring: scoringLabel(scoreValue),
    rxcui,
    unii: Array.isArray(o.openfda?.unii) ? o.openfda.unii : o.openfda?.unii ? [o.openfda.unii] : [],
    deaSchedule,
    federalSchedule,
    federalScheduleStatus: clipped.federal.status,
    federalScheduleBasis: basisFor(clipped.federal),
    federalLabelerAgreement: agreement,
    kansasSchedule,
    kansasScheduleStatus: clipped.kansas.status,
    kansasScheduleBasis: basisFor(clipped.kansas),
    kansasScheduleNote: 'Matched against official Kansas statutes where marked; verify current K.S.A. 65-4101 et seq. before relying on a state classification. This is not legal advice.',
    mediaRefs,
    hasLabelMedia: mediaRefs.length > 0,
    photoStatus: 'not_redistributed',
    photoNote: 'Reference photography is not redistributed in this POC because redistribution rights are unresolved; use the official DailyMed source link.',
    packaging,
    conflicts,
    sourceVariances,
    flags,
    source,
    sourcePublishedDate: spl?.effectiveDate ?? null,
    firstSeenAt: prev?.firstSeenAt ?? nowIso,
    lastVerifiedAt: nowIso,
    lastSeenAt: nowIso,
  }
}

function physicalSignature(r) {
  return JSON.stringify([r.imprint ?? null, [...(r.colors ?? [])].sort(), [...(r.shapes ?? [])].sort(), r.sizeMm ?? null, r.scoreValue ?? null])
}

async function loadPrevious() {
  const read = async (name) => {
    try { return JSON.parse(await fs.readFile(path.join(OUT, name), 'utf8')) } catch { return null }
  }
  // Previous compact/legacy data is kept as JSON full records for compatibility with the
  // earlier sample release, then rewritten compactly by this pipeline.
  const cur = await read('current.json')
  const hist = await read('historical.json')
  const meta = await read('meta.json')
  if (cur?.schema === 2) {
    const { decodeIndex } = await import('../site/codec.mjs')
    return { current: decodeIndex(cur), historical: decodeIndex(hist), meta }
  }
  return { current: cur?.records ?? [], historical: hist?.records ?? [], meta }
}

// ---------------------------------------------------------------------------
// 4. Main
// ---------------------------------------------------------------------------
async function main() {
  const t0 = Date.now()
  await fs.mkdir(RAW_TMP, { recursive: true })
  await fs.mkdir(DOCS, { recursive: true })
  log(`corpus sync start: fetchLimit=${MAX_FETCH || 'all-due'}, concurrency=${CONCURRENCY}, refreshDays=${REFRESH_DAYS}`)

  const cache = await loadCache()
  const previous = await loadPrevious()
  const ndc = await loadOpenFdaExport()
  const { selected, setids, population } = selectPopulation(ndc.records)
  const rawRecordCount = ndc.records.length
  // Release the raw openFDA array (139k verbose records) before the heavy SPL parsing phase.
  ndc.records.length = 0
  population.exportDate = ndc.exportDate
  log(`openFDA export ${ndc.exportDate}: ${rawRecordCount} records -> ${population.uniqueEligibleProductNdcs} unique eligible oral solid product NDCs, ${population.uniqueRequiredSplSetIds} SPL SET IDs, ${population.duplicateProductNdcListingsDeduped} duplicate NDC listings deduped`)

  const nowMs = Date.now()
  const staleBeforeMs = nowMs - REFRESH_DAYS * 86400000
  const required = [...setids]
  const hash = (s) => crypto.createHash('sha256').update(`cophub-full-corpus-v1:${s}`).digest('hex')
  let dueSetIds = required.filter((sid) => entryDue(cache.labels[sid], nowMs, staleBeforeMs)).sort((a, b) => hash(a).localeCompare(hash(b)))
  const missingSetIds = required.filter((sid) => !cacheEntryUsable(cache.labels[sid]))
  const staleSetIds = required.filter((sid) => cacheEntryUsable(cache.labels[sid]) && (cache.labels[sid].fetchedAt ?? 0) < staleBeforeMs)
  if (SHARD_INDEX != null) {
    dueSetIds = dueSetIds.filter((sid) => parseInt(hash(sid).slice(0, 8), 16) % SHARD_COUNT === SHARD_INDEX)
    log(`shard ${SHARD_INDEX + 1}/${SHARD_COUNT}: ${dueSetIds.length} due labels (cache already has ${Object.keys(cache.labels).length} labels)`)
    if (dueSetIds.length) await fetchSplBatch(cache, dueSetIds, { autocommit: false })
    else await saveCache(cache)
    cache.updatedAt = new Date().toISOString()
    const shardFile = path.join(STATE, `shard-${SHARD_INDEX}.json.gz`)
    await writeAtomic(shardFile, zlib.gzipSync(Buffer.from(JSON.stringify(cache)), { level: 6 }))
    log(`shard ${SHARD_INDEX + 1}/${SHARD_COUNT} complete: ${stats.setidsSucceeded} ok, ${stats.setidsFailed} failed; wrote ${shardFile}`)
    return
  }
  log(`SPL cache: ${Object.keys(cache.labels).length} entries total, ${required.length - dueSetIds.length} up to date; due=${dueSetIds.length} (missing=${missingSetIds.length}, stale refresh or retry=${Math.max(0, dueSetIds.length - missingSetIds.length)})`)
  if (dueSetIds.length) await fetchSplBatch(cache, dueSetIds)
  else await saveCache(cache)

  // Recompute completeness after this batch: labels are pending only if never attempted or
  // currently due for retry/stale refresh; recent archived-label failures are counted as
  // unavailable with backoff rather than blocking a complete snapshot forever.
  const nowAfter = Date.now()
  const neverAttemptedAfter = required.filter((sid) => !cache.labels[sid])
  const failedAfter = required.filter((sid) => cache.labels[sid] && !cacheEntryUsable(cache.labels[sid]))
  const retryDueAfter = failedAfter.filter((sid) => retryDue(cache.labels[sid], nowAfter))
  const pendingLabelsAfter = neverAttemptedAfter.length + retryDueAfter.length
  const fetchComplete = pendingLabelsAfter === 0
  const refreshBacklogAfter = required.filter((sid) => cacheEntryUsable(cache.labels[sid]) && (cache.labels[sid].fetchedAt ?? 0) < staleBeforeMs).length
  const fetchedThisRun = stats.setidsSucceeded
  const missingBefore = missingSetIds.length

  // Official controlled-substance sources fetched and parsed in the cloud.
  log('Fetching official federal and Kansas controlled-substance sources...')
  const rawControlled = await fetchOfficialControlledSources()
  const controlled = buildControlledSources(rawControlled)
  await writeAtomic(path.join(DOCS, 'controlled-sources.json'), JSON.stringify({
    generatedAt: NOW_ISO,
    federal: { issueDate: controlled.meta.issueDate, url: controlled.meta.ecfrUrl, sections: controlled.meta.federalSections, termCount: controlled.meta.federalTermCount },
    kansas: { urls: controlled.meta.kansasUrls, sections: controlled.meta.kansasSections, termCount: controlled.meta.kansasTermCount },
    note: 'Official source checksums and extracted normalized terms are used for independent matching. This is an automated regulatory source check, not legal advice.',
    sourceChecksums: {
      ecfrPart1308Sha256: crypto.createHash('sha256').update(rawControlled.cfrXml).digest('hex'),
      kansasPages: Object.fromEntries(Object.entries(rawControlled.kansasPages).map(([k, v]) => [k, crypto.createHash('sha256').update(v).digest('hex')])),
    },
  }, null, 2) + '\n')
  log(`Controlled sources: 21 CFR Part 1308 issue ${controlled.meta.issueDate} (${controlled.meta.federalTermCount} terms), Kansas ${controlled.meta.kansasTermCount} terms`)

  // Build SPL product lookup from every usable cache entry.
  const splByNdc = new Map()
  for (const [sid, entry] of Object.entries(cache.labels)) {
    if (!cacheEntryUsable(entry)) continue
    const base = { effectiveDate: entry.publishedDate ?? null, mediaRefs: entry.mediaRefs ?? [], setid: sid }
    for (const p of entry.products) {
      const key = ndcDigits(p.ndc)
      if (key) splByNdc.set(key, { ...p, ...base })
    }
  }
  const prevById = new Map([...previous.current, ...previous.historical].map((r) => [r.id, r]))
  const generated = []
  const physicalChangeHist = []
  let splProductMatched = 0
  let splProductUnmatched = 0
  let noSetid = 0
  let unavailable = 0
  let requireLabelFetch = 0
  for (const o of selected) {
    const ndcVal = cleanString(o.product_ndc)
    if (!ndcVal) continue
    const sid = getSplSetId(o)
    const entry = sid ? cache.labels[sid] : null
    let spl = null
    if (sid && cacheEntryUsable(entry)) {
      const key = ndcDigits(ndcVal)
      const own = entry.products.find((p) => ndcDigits(p.ndc) === key)
      const fallback = own || splByNdc.get(key)
      if (fallback) {
        spl = { ...fallback, effectiveDate: entry.publishedDate ?? fallback.effectiveDate ?? null, mediaRefs: entry.mediaRefs ?? [] }
        splProductMatched++
      } else {
        splProductUnmatched++
      }
    } else if (!sid) noSetid++
    else { unavailable++; if (!cache.labels[sid] || !cache.labels[sid].lastError) requireLabelFetch++ }
    const prev = prevById.get(`ndc:${ndcVal}`)
    const rec = buildRecord(o, spl, prev, NOW_ISO, controlled, controlled.meta, ndc.exportDate)
    const addFlag = (f) => { if (!rec.flags.includes(f)) rec.flags.push(f) }
    if (sid && !spl) {
      if (!entry) addFlag('pending_dailymed_fetch')
      else if (!cacheEntryUsable(entry)) addFlag('dailymed_label_unavailable')
      else addFlag('no_dailymed_physical_characteristics')
    }
    if (prev && prev.imprint && rec.imprint && physicalSignature(prev) !== physicalSignature(rec)) {
      const archived = {
        ...prev,
        id: `${prev.id}@superseded-${String(prev.lastSeenAt ?? prev.lastVerifiedAt ?? 'prior').slice(0, 10)}`,
        status: 'historical',
        historical: true,
        marketingStatus: 'Historical / superseded appearance',
        historicalReason: 'physical_characteristics_changed_between_sync_runs',
        supersededBy: rec.id,
        preservedAt: NOW_ISO,
      }
      physicalChangeHist.push(archived)
      rec.conflicts.push({ field: 'physicalAppearance', previous: { imprint: prev.imprint, colors: prev.colors, shapes: prev.shapes, sizeMm: prev.sizeMm, scoreValue: prev.scoreValue }, current: { imprint: rec.imprint, colors: rec.colors, shapes: rec.shapes, sizeMm: rec.sizeMm, scoreValue: rec.scoreValue }, note: 'Physical appearance changed since the previous verified run; previous record preserved separately in historical data.' })
      if (!rec.flags.includes('conflicting_sources')) rec.flags.push('conflicting_sources')
    }
    generated.push(rec)
  }

  const current = generated.filter((r) => r.status === 'current')
  const generatedHistorical = generated.filter((r) => r.status === 'historical')
  const currentIds = new Set(current.map((r) => r.id))
  const generatedHistoricalIds = new Set(generatedHistorical.map((r) => r.id))
  const historicalById = new Map()
  const normalizeLegacyRecord = (old) => old.federalLabelerAgreement ? old : {
    ...old,
    federalSchedule: old.federalSchedule ?? null,
    federalScheduleStatus: old.federalScheduleStatus ?? (old.federalSchedule ? 'verified_match' : 'not_matched_in_official_source'),
    federalScheduleBasis: old.federalScheduleBasis ?? null,
    federalLabelerAgreement: old.federalLabelerAgreement ?? 'legacy_prior_record',
    kansasSchedule: old.kansasSchedule ?? null,
    kansasScheduleStatus: old.kansasScheduleStatus ?? (old.kansasSchedule ? 'verified_match' : 'not_matched_in_official_source'),
    kansasScheduleBasis: old.kansasScheduleBasis ?? null,
    sourceVariances: old.sourceVariances ?? [],
  }
  for (const r of previous.historical) historicalById.set(r.id, normalizeLegacyRecord(r))
  for (const r of physicalChangeHist) historicalById.set(r.id, r)
  for (const r of generatedHistorical) historicalById.set(r.id, r)
  // Retain previously published current listings that vanished from the latest official NDC snapshot.
  let retainedFromPrior = 0
  for (const old of previous.current) {
    if (currentIds.has(old.id) || generatedHistoricalIds.has(old.id)) continue
    const moved = {
      ...normalizeLegacyRecord(old),
      status: 'historical',
      historical: true,
      marketingStatus: 'Historical / retained from prior verified run',
      historicalReason: 'not_present_in_latest_openfda_snapshot',
      retainedAt: NOW_ISO,
      federalSchedule: old.federalSchedule ?? null,
      federalScheduleStatus: old.federalScheduleStatus ?? (old.federalSchedule ? 'verified_match' : 'not_matched_in_official_source'),
      federalLabelerAgreement: old.federalLabelerAgreement ?? 'legacy_prior_record',
      kansasSchedule: old.kansasSchedule ?? null,
      kansasScheduleStatus: old.kansasScheduleStatus ?? (old.kansasSchedule ? 'verified_match' : 'not_matched_in_official_source'),
      sourceVariances: old.sourceVariances ?? [],
    }
    historicalById.set(moved.id, moved)
    retainedFromPrior++
  }
  const historical = [...historicalById.values()].filter((r) => !currentIds.has(r.id) && !generatedHistoricalIds.has(r.id))
  // Generated historical records supersede any previous record with the same id.
  const finalHistoricalMap = new Map(historical.map((r) => [r.id, r]))
  for (const r of generatedHistorical) finalHistoricalMap.set(r.id, r)
  for (const r of physicalChangeHist) finalHistoricalMap.set(r.id, r)
  const split = (list) => list.sort((a, b) => String(a.productNdc).localeCompare(String(b.productNdc)) || String(a.id).localeCompare(String(b.id)))
  const finalCurrent = split(current)
  const sortedHistorical = split([...finalHistoricalMap.values()].filter((r) => !currentIds.has(r.id)))
  const searchRecords = [...finalCurrent, ...sortedHistorical]

  log(`Built ${searchRecords.length} records: ${finalCurrent.length} current, ${sortedHistorical.length} historical; SPL product matched ${splProductMatched}, unmatched ${splProductUnmatched}, no SET ID ${noSetid}, labels unavailable/failed ${unavailable}`)

  // Statistics, validation, metadata and compact encoding.
  const coverage = computeStats(finalCurrent, sortedHistorical)
  const flagsCount = {}
  for (const r of searchRecords) for (const f of r.flags ?? []) flagsCount[f] = (flagsCount[f] ?? 0) + 1
  const agreementCounts = {}
  for (const r of searchRecords) agreementCounts[r.federalLabelerAgreement] = (agreementCounts[r.federalLabelerAgreement] ?? 0) + 1
  const unresolvedByField = {}
  let resolvedVarianceCount = 0
  let recordsWithVariances = 0
  for (const r of searchRecords) {
    for (const c of r.conflicts ?? []) unresolvedByField[c.field] = (unresolvedByField[c.field] ?? 0) + 1
    if (r.sourceVariances?.length) { recordsWithVariances++; resolvedVarianceCount += r.sourceVariances.length }
  }
  const resolvedByField = {}
  for (const r of searchRecords) for (const v of r.sourceVariances ?? []) resolvedByField[v.field] = (resolvedByField[v.field] ?? 0) + 1

  // Physical appearance deduplication: unique combination of imprint, colors, shapes,
  // size, score and dosage form (NOT package identifiers).
  const appearanceKeys = new Set()
  for (const r of searchRecords) {
    const hasPhysical = r.imprint || r.colors.length || r.shapes.length || r.sizeMm != null || r.scoreValue != null
    if (!hasPhysical) continue
    appearanceKeys.add(JSON.stringify([r.imprint ?? null, [...(r.colors ?? [])].sort(), [...(r.shapes ?? [])].sort(), r.sizeMm ?? null, r.scoreValue ?? null, normalizeName(r.dosageForm)]))
  }
  const uniquePhysicalAppearances = appearanceKeys.size
  const uniquePillAppearances = new Set(searchRecords.filter((r) => r.imprint).map((r) => normalizeImprint(r.imprint).compact).filter(Boolean)).size

  const baseMeta = {
    schema: 2,
    generatedAt: NOW_ISO,
    syncDate: TODAY,
    mode: 'full-corpus-incremental',
    productsRequested: searchRecords.length,
    labelsRequested: required.length,
    labelsSucceeded: required.filter((sid) => cacheEntryUsable(cache.labels[sid])).length,
    labelsFailed: required.filter((sid) => cache.labels[sid] && !cacheEntryUsable(cache.labels[sid])).length,
    labelsFetchedThisRun: fetchedThisRun,
  }
  const meta = {
    ...baseMeta,
    counts: {
      totalRecords: coverage.totalRecords,
      currentRecords: coverage.currentRecords,
      historicalRecords: coverage.historicalRecords,
      searchablePillRecords: coverage.searchablePillRecords,
      uniqueImprints: coverage.uniqueImprints,
      uniquePhysicalAppearances,
      uniqueNDCProducts: new Set(searchRecords.map((r) => r.productNdc)).size,
      duplicateNdcs: coverage.duplicateNdcs,
      recordsWithConflicts: coverage.recordsWithConflicts,
      totalConflicts: coverage.totalConflicts,
      recordsWithResolvedVariances: recordsWithVariances,
      resolvedSourceVariances: resolvedVarianceCount,
      unresolvedConflictsByField: unresolvedByField,
      resolvedSourceVariancesByField: resolvedByField,
      openFdaBuckets: { rx: 0, otc: 0, controlled: 0, historical: 0 },
      federalLabelerAgreement: agreementCounts,
      flags: flagsCount,
    },
    coverage: {
      ...coverage.coverage,
      federalScheduleVerified: { count: searchRecords.filter((r) => r.federalScheduleStatus === 'verified_match').length, pct: searchRecords.length ? Math.round((searchRecords.filter((r) => r.federalScheduleStatus === 'verified_match').length / searchRecords.length) * 1000) / 10 : 0 },
      kansasScheduleVerified: { count: searchRecords.filter((r) => r.kansasScheduleStatus === 'verified_match').length, pct: searchRecords.length ? Math.round((searchRecords.filter((r) => r.kansasScheduleStatus === 'verified_match').length / searchRecords.length) * 1000) / 10 : 0 },
      labelMediaRefs: { count: searchRecords.filter((r) => r.hasLabelMedia).length, pct: searchRecords.length ? Math.round((searchRecords.filter((r) => r.hasLabelMedia).length / searchRecords.length) * 1000) / 10 : 0 },
      verifiedPhotographsRedistributed: { count: 0, pct: 0 },
    },
    population: {
      ...population,
      splCacheLabelsUsable: Object.values(cache.labels).filter(cacheEntryUsable).length,
      splCacheLabelFetchFailures: Object.values(cache.labels).filter((e) => e && !cacheEntryUsable(e)).length,
      splProductMatched,
      splProductUnmatched,
      labelsUnavailableOrFailed: unavailable,
      recordsWithoutSplSetId: noSetid,
      retainedPreviousCurrentAsHistorical: retainedFromPrior,
    },
    cloud: {
      provider: 'GitHub Actions (ubuntu-latest, public-repository free minutes)',
      runId: process.env.GITHUB_RUN_ID ?? null,
      runUrl: process.env.GITHUB_SERVER_URL && process.env.GITHUB_REPOSITORY ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}` : null,
      commit: process.env.GITHUB_SHA ?? null,
      durationMs: Date.now() - t0,
      fetchLimit: MAX_FETCH,
      concurrency: CONCURRENCY,
      refreshDays: REFRESH_DAYS,
      apiRequests: stats.apiRequests,
      openFdaRequests: stats.openFdaRequests,
      openFdaDownloadBytes: stats.openFdaDownloadBytes,
      openFdaExportRecords: stats.openFdaExportRecords,
      dailyMedRequests: stats.dailyMedRequests,
      dailyMedBytes: stats.dailyMedBytes,
      setidsAttempted: stats.setidsAttempted,
      setidsSucceeded: stats.setidsSucceeded,
      setidsFailed: stats.setidsFailed,
      setidsMissingBefore: missingBefore,
      setidsMissingAfter: pendingLabelsAfter,
      setidsNeverAttemptedAfter: neverAttemptedAfter.length,
      setidsUnavailableAfter: failedAfter.length,
      setidsRetryDueAfter: retryDueAfter.length,
      refreshBacklogAfter,
      fetchComplete,
      pendingLabelSetIds: pendingLabelsAfter,
      rawFilesWritten: stats.rawFilesWritten,
      rawFilesDeleted: stats.rawFilesDeleted,
      rawArchivePersisted: false,
      rawStorage: 'runner temp directory; openFDA zip deleted after extraction; SPL XML deleted immediately after parse',
      failures: stats.failures.slice(0, 50),
      peakRssBytes: process.memoryUsage().rss,
      cacheBytes: (await fs.stat(CACHE_FILE)).size,
    },
    controlledSources: controlled.meta,
    expenses: {
      estimatedMonthlyUsd: 0,
      notes: 'No paid APIs, subscriptions, ads, AI tokens or new infrastructure. openFDA/NLM APIs and official eCFR/Kansas statute sites are free public services; GitHub Actions public-repo minutes and GitHub Pages are within free allowances. Only compact normalized JSON is committed; raw archives are never committed or stored on personal devices by this pipeline.',
    },
    limitations: [
      'This is the eligible current openFDA NDC finished human oral solid-dose population plus ended listings present in that export. openFDA NDC removes many older discontinued listings, so it is not a complete historical Pillbox archive; prior published records are retained separately as historical.',
      'Reference photographs and manufacturer logos are not redistributed because redistribution rights are unresolved; only label-level media metadata coverage and official source links are provided.',
      'Independent federal (21 CFR Part 1308) and Kansas (K.S.A. 65-4101 et seq.) classification is an automated name/rule match, not legal advice. Conditional combination rules are applied for common limited-quantity narcotic combinations; labeler-reported openFDA schedules are retained separately and discrepancies are flagged.',
      'SPL imprint text is semicolon-delimited and may not identify which part appears on each side of the pill; side assignment is not fabricated.',
      'The source data can contain labeler errors. Naming/formatting variances are resolved only with explicit rules; unresolved conflicts are retained and flagged.',
      'This is a reference tool, not a forensic identification system; visual appearance cannot confirm chemical composition.',
    ],
    attribution: 'This product uses publicly available data courtesy of the U.S. National Library of Medicine (NLM), National Institutes of Health, Department of Health and Human Services; NLM is not responsible for the product and does not endorse or recommend this or any other product. FDA openFDA NDC data is public domain under CC0 (excluding GMDN content). Federal schedule sources: 21 CFR Part 1308 (eCFR). Kansas schedule sources: Kansas Office of Revisor of Statutes, K.S.A. 65-4105 through 65-4113.',
  }
  for (const r of searchRecords) {
    const b = r.source?.bucket
    if (b && meta.counts.openFdaBuckets[b] != null) meta.counts.openFdaBuckets[b]++
  }
  // Validate full records before encoding or replacing published files.
  const check = validateDataset(finalCurrent, sortedHistorical, meta)
  if (!check.ok) throw new Error(`dataset validation failed: ${check.errors.slice(0, 10).join('; ')}`)
  if (coverage.coverage.imprint.count < Number(process.env.PILL_MIN_IMPRINTS || 500)) throw new Error(`insufficient physical data: only ${coverage.coverage.imprint.count} records have an imprint`)
  if (searchRecords.length < Number(process.env.PILL_MIN_RECORDS || 500)) throw new Error(`insufficient eligible records: ${searchRecords.length}`)
  if (stats.setidsAttempted > 0 && stats.setidsSucceeded / stats.setidsAttempted < Number(process.env.PILL_MIN_FETCH_SUCCESS || 0.35)) throw new Error(`too many DailyMed failures: ${stats.setidsSucceeded}/${stats.setidsAttempted}`)

  // Encode compact dictionary-coded JSON (search index + current/historical partitions).
  const indexObj = encodeRecords(searchRecords, NOW_ISO)
  const currentObj = encodeRecords(finalCurrent, NOW_ISO)
  const historicalObj = encodeRecords(sortedHistorical, NOW_ISO)
  const metaObjForSize = structuredClone(meta)
  metaObjForSize.sizes = { currentBytes: 0, historicalBytes: 0, searchIndexBytes: 0, searchIndexGzipBytes: 0, totalBytes: 0, currentGzipBytes: 0, historicalGzipBytes: 0, totalGzipBytes: 0, dictionaryEntries: indexObj.dictionary.length }
  const currentText = JSON.stringify(currentObj)
  const historicalText = JSON.stringify(historicalObj)
  const searchText = JSON.stringify(indexObj)
  let metaText = JSON.stringify(metaObjForSize, null, 2) + '\n'
  // Iterate sizes until the embedded byte lengths stabilize.
  for (let i = 0; i < 5; i++) {
    const sizes = {
      currentBytes: Buffer.byteLength(currentText),
      historicalBytes: Buffer.byteLength(historicalText),
      searchIndexBytes: Buffer.byteLength(searchText),
      searchIndexGzipBytes: zlib.gzipSync(searchText, { level: 9 }).length,
      currentGzipBytes: zlib.gzipSync(currentText, { level: 9 }).length,
      historicalGzipBytes: zlib.gzipSync(historicalText, { level: 9 }).length,
      totalBytes: Buffer.byteLength(currentText) + Buffer.byteLength(historicalText) + Buffer.byteLength(searchText),
      totalGzipBytes: zlib.gzipSync(currentText, { level: 9 }).length + zlib.gzipSync(historicalText, { level: 9 }).length + zlib.gzipSync(searchText, { level: 9 }).length,
      dictionaryEntries: indexObj.dictionary.length,
    }
    meta.sizes = sizes
    metaText = JSON.stringify(meta, null, 2) + '\n'
  }
  // Self-check that the decoder restores record counts before publishing.
  const { decodeIndex } = await import('../site/codec.mjs')
  const decoded = decodeIndex(JSON.parse(searchText))
  if (decoded.length !== searchRecords.length) throw new Error(`codec round-trip count mismatch ${decoded.length} != ${searchRecords.length}`)
  if (decoded[0] && decoded[0].productNdc !== searchRecords[0].productNdc) throw new Error('codec round-trip order mismatch')

  await writeAtomic(path.join(OUT, 'current.json'), currentText)
  await writeAtomic(path.join(OUT, 'historical.json'), historicalText)
  await writeAtomic(path.join(OUT, 'search-index.json'), searchText)
  await writeAtomic(path.join(OUT, 'meta.json'), metaText)
  await writeAtomic(path.join(DOCS, 'corpus-population-analysis.json'), JSON.stringify({ generatedAt: NOW_ISO, population: meta.population, counts: meta.counts, coverage: meta.coverage, cloud: meta.cloud, sizes: meta.sizes, controlledSources: { issueDate: controlled.meta.issueDate, federalTermCount: controlled.meta.federalTermCount, kansasTermCount: controlled.meta.kansasTermCount } }, null, 2) + '\n')

  log('wrote dataset:', JSON.stringify({
    total: meta.counts.totalRecords, current: meta.counts.currentRecords, historical: meta.counts.historicalRecords,
    searchable: meta.counts.searchablePillRecords, uniqueImprints: meta.counts.uniqueImprints,
    uniquePhysicalAppearances: meta.counts.uniquePhysicalAppearances,
    imprintCoverage: meta.coverage.imprint.pct, colorCoverage: meta.coverage.color.pct, shapeCoverage: meta.coverage.shape.pct,
    photoMetadata: meta.coverage.photoMetadata.pct, federalVerified: meta.coverage.federalScheduleVerified.count, kansasVerified: meta.coverage.kansasScheduleVerified.count,
    unresolvedConflicts: meta.counts.totalConflicts, resolvedVariances: meta.counts.resolvedSourceVariances,
    searchIndexBytes: meta.sizes.searchIndexBytes, searchIndexGzipBytes: meta.sizes.searchIndexGzipBytes,
    fetchComplete: meta.cloud.fetchComplete, pendingLabels: meta.cloud.pendingLabelSetIds,
    cacheBytes: meta.cloud.cacheBytes, durationMs: meta.cloud.durationMs,
  }))
  if (check.warnings.length) log('validation warnings:', check.warnings.slice(0, 10).join(' | '))
}

try {
  await main()
} catch (err) {
  console.error('PILL CORPUS SYNC FAILED (previous validated dataset left unchanged):', err)
  process.exitCode = 1
} finally {
  try { await fs.rm(RAW_TMP, { recursive: true, force: true }) } catch {}
  try {
    if (fss.existsSync(RAW_TMP)) {
      for (const name of await fs.readdir(RAW_TMP)) await fs.rm(path.join(RAW_TMP, name), { recursive: true, force: true }).catch(() => {})
      await fs.rmdir(RAW_TMP).catch(() => {})
    }
  } catch {}
}
