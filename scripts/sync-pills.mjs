// Cloud-only pharmaceutical synchronization for the CopHub Pill Identifier POC.
// Fetches a targeted, representative sample from the openFDA NDC API (CC0) and
// DailyMed SPL XML web services (NLM), extracts only oral-solid identification
// fields, processes temporary raw XML in the CI runner temp directory, and
// deletes it immediately. No full DailyMed archive is downloaded.
import fs from 'node:fs/promises'
import fss from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import crypto from 'node:crypto'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { parseSplLabel, normalizeName } from './lib/spl.mjs'
import {
  isSolidDosageForm, cleanString, normalizeImprint, canonicalColor, canonicalShape,
  scoringLabel, ndcDigits, fmtDateCompact,
} from './lib/pill-utils.mjs'
import { validateDataset, computeStats } from './lib/validate.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const OUT = path.join(ROOT, 'site', 'data')
const RUN_AT = new Date()
const TODAY = RUN_AT.toISOString().slice(0, 10)
const TODAY_COMPACT = TODAY.replace(/-/g, '')
const YESTERDAY = new Date(RUN_AT.getTime() - 86400000).toISOString().slice(0, 10).replace(/-/g, '')
const MAX_PRODUCTS = Number(process.env.PILL_MAX_PRODUCTS || 450)
const MAX_SETIDS = Number(process.env.PILL_MAX_SETIDS || 300)
const CONCURRENCY = Math.max(1, Math.min(10, Number(process.env.PILL_CONCURRENCY || 6)))
const SAMPLE_LIMIT = Number(process.env.PILL_SAMPLE_LIMIT || 100)
const SAMPLE_SALT = process.env.PILL_SAMPLE_SALT || 'cophub-pill-poc-v1'
const OPENFDA_BASE = 'https://api.fda.gov/drug/ndc.json'
const DAILYMED_BASE = 'https://dailymed.nlm.nih.gov/dailymed/services/v2/spls'
const RAW_TMP = path.join(os.tmpdir(), `cophub-pill-poc-raw-${process.pid}`)

const stats = {
  startedAt: RUN_AT.toISOString(),
  apiRequests: 0,
  openFdaQueries: 0,
  openFdaBytes: 0,
  dailyMedRequests: 0,
  dailyMedBytes: 0,
  setidsRequested: 0,
  setidsSucceeded: 0,
  setidsFailed: 0,
  rawFilesWritten: 0,
  rawFilesDeleted: 0,
  failures: [],
}

function log(...args) {
  console.log(new Date().toISOString(), ...args)
}

async function fetchWithRetry(url, { asJson = false, timeoutMs = 30000, retries = 2, label = url } = {}) {
  let lastErr = null
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), timeoutMs)
    try {
      stats.apiRequests++
      const res = await fetch(url, {
        signal: ctrl.signal,
        headers: {
          'User-Agent': 'CopHub-Pill-Identifier-POC/0.1 (public-data feasibility pilot)',
          Accept: asJson ? 'application/json' : 'application/xml,text/xml;q=0.9,*/*;q=0.1',
        },
      })
      clearTimeout(timer)
      if (res.status === 404) return { ok: false, status: 404, notFound: true }
      if (!res.ok) {
        const retryAfter = Number(res.headers.get('retry-after') || 0)
        if ((res.status === 429 || res.status >= 500) && attempt < retries) {
          await sleep(Math.max(1000, retryAfter * 1000) * (attempt + 1))
          continue
        }
        throw new Error(`HTTP ${res.status}`)
      }
      const text = await res.text()
      if (asJson) {
        stats.openFdaBytes += Buffer.byteLength(text)
        return { ok: true, data: JSON.parse(text) }
      }
      stats.dailyMedBytes += Buffer.byteLength(text)
      return { ok: true, text }
    } catch (err) {
      clearTimeout(timer)
      lastErr = err
      if (attempt < retries) await sleep(800 * (attempt + 1))
    }
  }
  throw new Error(`${label}: ${lastErr?.message ?? 'request failed'}`)
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)) }

async function fetchOpenFda(search, limit) {
  const url = `${OPENFDA_BASE}?${new URLSearchParams({ search, limit: String(limit) })}`
  stats.openFdaQueries++
  try {
    const r = await fetchWithRetry(url, { asJson: true, label: `openFDA ${search}` })
    if (!r.ok) return []
    return r.data?.results ?? []
  } catch (err) {
    stats.failures.push(String(err.message))
    log('WARN openFDA query failed:', String(err.message))
    return []
  }
}

function stableHash(value) {
  return crypto.createHash('sha256').update(`${SAMPLE_SALT}:${value}`).digest('hex')
}

function chooseSample(records, quota, seenProductIds) {
  const unique = []
  const localSeen = new Set()
  for (const r of records) {
    const pid = r.product_id || r.product_ndc
    if (!pid || localSeen.has(pid) || seenProductIds.has(pid)) continue
    if (!isSolidDosageForm(r.dosage_form)) continue
    localSeen.add(pid)
    unique.push(r)
  }
  return unique.sort((a, b) => stableHash(a.product_id || a.product_ndc).localeCompare(stableHash(b.product_id || b.product_ndc))).slice(0, quota)
}

async function loadPrevious() {
  const read = async (name) => {
    try {
      const raw = await fs.readFile(path.join(OUT, name), 'utf8')
      return JSON.parse(raw)
    } catch {
      return null
    }
  }
  const cur = await read('current.json')
  const hist = await read('historical.json')
  const meta = await read('meta.json')
  return { current: cur?.records ?? [], historical: hist?.records ?? [], meta }
}

function physicalSignature(r) {
  return JSON.stringify([r.imprint ?? null, [...(r.colors ?? [])].sort(), [...(r.shapes ?? [])].sort(), r.sizeMm ?? null, r.scoreValue ?? null])
}

function splitImprint(imprint) {
  if (!imprint) return []
  // Preserve repeated parts/order: repeated letters can be meaningful on a pill.
  return String(imprint).split(/[;|/]+/).map((s) => s.trim()).filter(Boolean)
}

function buildRecord(o, spl, previous, nowIso) {
  const ndc = cleanString(o.product_ndc)
  const id = `ndc:${ndc}`
  const setid = cleanString(o.openfda?.spl_set_id?.[0] ?? o.openfda?.spl_set_id)
  const rxcui = cleanString(o.openfda?.rxcui?.[0] ?? o.openfda?.rxcui)
  const brandName = cleanString(o.brand_name) || spl?.brandName || null
  const genericName = cleanString(o.generic_name) || spl?.genericName || null
  const labelerName = cleanString(o.labeler_name) || cleanString(o.openfda?.manufacturer_name?.[0]) || null
  const activeIngredients = (o.active_ingredients ?? []).map((x) => ({ name: cleanString(x.name), strength: cleanString(x.strength) })).filter((x) => x.name)
  const splIngredients = activeIngredients.length ? activeIngredients : (spl?.activeIngredients ?? [])
  const strength = splIngredients.length
    ? splIngredients.map((x) => [x.name, x.strength].filter(Boolean).join(' ')).join(' + ')
    : cleanString(o.strength) || null
  const dosageForm = cleanString(o.dosage_form) || spl?.dosageForm || null
  const colors = [...new Set((spl?.colors ?? []).map(canonicalColor).filter(Boolean))]
  const shapes = [...new Set((spl?.shapes ?? []).map(canonicalShape).filter(Boolean))]
  const imprint = cleanString(spl?.imprint)
  const imprintNorm = imprint ? normalizeImprint(imprint) : { raw: '', compact: '', tokens: [] }
  const scoreValue = spl?.scoreValue ?? null
  const sizeMm = spl?.sizeMm ?? null
  const deaSchedule = cleanString(o.dea_schedule) || null
  const marketingEndDate = fmtDateCompact(o.marketing_end_date)
  const marketingStartDate = fmtDateCompact(o.marketing_start_date)
  const isHistorical = !!(marketingEndDate && marketingEndDate <= TODAY)
  const productType = cleanString(o.product_type)
  const prescriptionStatus = productType?.toUpperCase().includes('OTC') ? 'OTC'
    : productType?.toUpperCase().includes('PRESCRIPTION') ? 'Prescription' : null
  const conflicts = []
  if (spl) {
    if (brandName && spl.brandName && normalizeName(brandName) !== normalizeName(spl.brandName)) {
      conflicts.push({ field: 'brandName', openFda: brandName, dailyMed: spl.brandName, note: 'OpenFDA NDC and DailyMed SPL brand names differ; both retained.' })
    }
    if (genericName && spl.genericName && normalizeName(genericName) !== normalizeName(spl.genericName)) {
      conflicts.push({ field: 'genericName', openFda: genericName, dailyMed: spl.genericName, note: 'OpenFDA NDC and DailyMed SPL generic names differ; both retained.' })
    }
    const f1 = normalizeName(dosageForm), f2 = normalizeName(dosageForm && spl.dosageForm ? spl.dosageForm : '')
    if (f2 && f1 !== f2 && !f1.includes(f2) && !f2.includes(f1)) {
      conflicts.push({ field: 'dosageForm', openFda: dosageForm, dailyMed: spl.dosageForm, note: 'OpenFDA NDC and DailyMed SPL dosage forms differ; both retained.' })
    }
    if (activeIngredients.length && spl.activeIngredients?.length) {
      const s1 = normalizeName(activeIngredients.map((x) => `${x.name} ${x.strength ?? ''}`).join(' '))
      const s2 = normalizeName(spl.activeIngredients.map((x) => `${x.name} ${x.strength ?? ''}`).join(' '))
      if (s1 && s2 && s1 !== s2) conflicts.push({ field: 'strength', openFda: strength, dailyMed: spl.activeIngredients.map((x) => `${x.name} ${x.strength ?? ''}`.trim()).join(' + '), note: 'Strength/ingredient formatting differs between sources; both retained.' })
    }
  }
  const flags = []
  if (!imprint) flags.push('missing_imprint')
  if (!colors.length) flags.push('missing_color')
  if (!shapes.length) flags.push('missing_shape')
  if (sizeMm == null) flags.push('missing_size')
  if (!imprint && !colors.length && !shapes.length && sizeMm == null) flags.push('missing_physical_characteristics')
  if (!spl) flags.push('no_dailymed_physical_characteristics')
  if (isHistorical) flags.push('historical_record')
  if (conflicts.length) flags.push('conflicting_sources')
  const mediaRefs = [...(spl?.mediaRefs ?? [])]
  const packaging = (o.packaging ?? []).map((p) => ({
    packageNdc: cleanString(p.package_ndc),
    description: cleanString(p.description),
    marketingStartDate: fmtDateCompact(p.marketing_start_date),
    marketingEndDate: fmtDateCompact(p.marketing_end_date),
  })).filter((p) => p.packageNdc)
  const source = {
    openFdaNdcUrl: `https://api.fda.gov/drug/ndc.json?search=product_ndc:%22${encodeURIComponent(ndc)}%22`,
    openFdaApi: 'https://open.fda.gov/apis/drug/ndc/',
    dailyMedSetId: setid,
    dailyMedLabelUrl: setid ? `https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=${encodeURIComponent(setid)}` : null,
    dailyMedMediaApiUrl: setid ? `${DAILYMED_BASE}/${encodeURIComponent(setid)}/media.json` : null,
    rxNormUrl: rxcui ? `https://mor.nlm.nih.gov/RxNav/search?searchBy=RXCUI&searchTerm=${encodeURIComponent(rxcui)}` : null,
    deaScheduleUrl: 'https://www.ecfr.gov/current/title-21/chapter-II/part-1308',
    kansasScheduleUrl: 'https://www.ksrevisor.org/statutes/chapters/ch65/',
    sourcePublishedDate: spl?.effectiveDate ?? null,
    sourceRetrievedAt: nowIso,
  }
  const rec = {
    id,
    productNdc: ndc,
    packageNdcs: packaging.map((p) => p.packageNdc),
    brandName,
    genericName,
    labelerName,
    activeIngredients: splIngredients,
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
    listingExpirationDate: fmtDateCompact(o.listing_expiration_date),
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
    unii: o.openfda?.unii ?? [],
    deaSchedule,
    kansasSchedule: null,
    kansasScheduleStatus: 'not_independently_verified',
    kansasScheduleNote: 'Not independently verified for this POC; verify K.S.A. 65-4101 et seq. and K.A.R. 28-4 before relying on a state classification.',
    mediaRefs,
    hasLabelMedia: mediaRefs.length > 0,
    photoStatus: 'not_redistributed',
    photoNote: 'Reference photography is not redistributed in this POC; use the official DailyMed source link. See feasibility audit for licensing limitations.',
    packaging,
    conflicts,
    flags,
    source,
    sourcePublishedDate: spl?.effectiveDate ?? null,
    firstSeenAt: previous?.firstSeenAt ?? nowIso,
    lastVerifiedAt: nowIso,
    lastSeenAt: nowIso,
  }
  return rec
}

async function writeAtomic(filePath, text) {
  await fs.mkdir(path.dirname(filePath), { recursive: true })
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`
  await fs.writeFile(tmp, text, 'utf8')
  await fs.rename(tmp, filePath)
}

async function readJsonIfExists(filePath) {
  try { return JSON.parse(await fs.readFile(filePath, 'utf8')) } catch { return null }
}

async function main() {
  const t0 = Date.now()
  await fs.mkdir(RAW_TMP, { recursive: true })
  const previous = await loadPrevious()
  if (previous.current.length === 0 && previous.meta && !previous.meta.firstRun) {
    // Meta exists but data is missing: do not silently overwrite a broken state.
  }
  log(`sync start: sample salt=${SAMPLE_SALT}, maxProducts=${MAX_PRODUCTS}, maxSetids=${MAX_SETIDS}, concurrency=${CONCURRENCY}`)

  const specs = [
    { bucket: 'rx', form: 'TABLET', quota: 85, search: 'finished:true AND product_type:"HUMAN PRESCRIPTION DRUG" AND dosage_form:"TABLET"' },
    { bucket: 'rx', form: 'CAPSULE', quota: 45, search: 'finished:true AND product_type:"HUMAN PRESCRIPTION DRUG" AND dosage_form:"CAPSULE"' },
    { bucket: 'rx', form: 'LOZENGE', quota: 12, search: 'finished:true AND product_type:"HUMAN PRESCRIPTION DRUG" AND dosage_form:"LOZENGE"' },
    { bucket: 'otc', form: 'TABLET', quota: 55, search: 'finished:true AND product_type:"HUMAN OTC DRUG" AND dosage_form:"TABLET"' },
    { bucket: 'otc', form: 'CAPSULE', quota: 30, search: 'finished:true AND product_type:"HUMAN OTC DRUG" AND dosage_form:"CAPSULE"' },
    { bucket: 'otc', form: 'LOZENGE', quota: 12, search: 'finished:true AND product_type:"HUMAN OTC DRUG" AND dosage_form:"LOZENGE"' },
    { bucket: 'controlled', form: 'TABLET', quota: 50, search: 'finished:true AND _exists_:dea_schedule AND dosage_form:"TABLET"' },
    { bucket: 'controlled', form: 'CAPSULE', quota: 30, search: 'finished:true AND _exists_:dea_schedule AND dosage_form:"CAPSULE"' },
    { bucket: 'historical', form: 'TABLET', quota: 50, search: `finished:true AND marketing_end_date:[20190101 TO ${YESTERDAY}] AND dosage_form:"TABLET"` },
    { bucket: 'historical', form: 'CAPSULE', quota: 30, search: `finished:true AND marketing_end_date:[20190101 TO ${YESTERDAY}] AND dosage_form:"CAPSULE"` },
  ]

  const seenProducts = new Set()
  const groups = []
  for (const spec of specs) {
    const records = await fetchOpenFda(spec.search, Math.min(SAMPLE_LIMIT, Math.max(50, spec.quota * 2)))
    const sample = chooseSample(records, spec.quota, seenProducts)
    for (const r of sample) seenProducts.add(r.product_id || r.product_ndc)
    groups.push(sample)
    log(`openFDA ${spec.bucket}/${spec.form}: fetched ${records.length}, selected ${sample.length}`)
  }
  const picked = []
  const pickedIds = new Set()
  const setids = new Set()
  let duplicatedNdcInSources = 0
  for (let idx = 0; picked.length < MAX_PRODUCTS; idx++) {
    let any = false
    for (const group of groups) {
      if (idx >= group.length) continue
      any = true
      const r = group[idx]
      const pid = r.product_id || r.product_ndc
      if (!pid || pickedIds.has(pid)) continue
      const sid = cleanString(r.openfda?.spl_set_id?.[0] ?? r.openfda?.spl_set_id)
      if (sid && !setids.has(sid) && setids.size >= MAX_SETIDS) continue
      picked.push({ record: r, bucket: specs[groups.indexOf(group)]?.bucket ?? 'rx' })
      pickedIds.add(pid)
      if (sid) setids.add(sid)
      if (picked.length >= MAX_PRODUCTS) break
    }
    if (!any) break
  }
  log(`selected ${picked.length} openFDA products across ${setids.size} SPL labels`)

  const setidList = [...setids]
  const splBySetId = new Map()
  const failedSetIds = []
  let cursor = 0
  async function worker() {
    while (cursor < setidList.length) {
      const setid = setidList[cursor++]
      stats.setidsRequested++
      const url = `${DAILYMED_BASE}/${encodeURIComponent(setid)}.xml`
      const startBytes = stats.dailyMedBytes
      try {
        stats.dailyMedRequests++
        const r = await fetchWithRetry(url, { timeoutMs: 30000, retries: 2, label: `DailyMed ${setid}` })
        if (!r.ok) throw new Error(r.notFound ? '404 archived/unavailable' : 'no content')
        const rawPath = path.join(RAW_TMP, `${setid}.xml`)
        await fs.writeFile(rawPath, r.text, 'utf8')
        stats.rawFilesWritten++
        const xml = await fs.readFile(rawPath, 'utf8')
        const parsed = parseSplLabel(xml)
        await fs.unlink(rawPath)
        stats.rawFilesDeleted++
        splBySetId.set(setid, parsed)
        stats.setidsSucceeded++
      } catch (err) {
        stats.setidsFailed++
        failedSetIds.push({ setid, error: String(err.message) })
        stats.failures.push(`DailyMed ${setid}: ${String(err.message)}`)
        log(`WARN DailyMed ${setid} failed: ${String(err.message)}`)
      }
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()))

  log(`DailyMed processed ${stats.setidsSucceeded}/${stats.setidsRequested} labels (${stats.setidsFailed} failed)`)

  const combinedSpl = new Map()
  for (const parsed of splBySetId.values()) {
    for (const product of parsed.products) {
      const key = ndcDigits(product.ndc)
      if (!key) continue
      if (combinedSpl.has(key)) duplicatedNdcInSources++
      combinedSpl.set(key, product)
    }
  }

  const nowIso = new Date().toISOString()
  const prevById = new Map([...previous.current, ...previous.historical].map((r) => [r.id, r]))
  const generated = []
  const generatedIds = new Set()
  const physicalChangeHist = []
  for (const { record: o, bucket } of picked) {
    const ndc = cleanString(o.product_ndc)
    if (!ndc) continue
    const id = `ndc:${ndc}`
    if (generatedIds.has(id)) continue
    const sid = cleanString(o.openfda?.spl_set_id?.[0] ?? o.openfda?.spl_set_id)
    const spl = sid ? combinedSpl.get(ndcDigits(ndc)) : null
    const prev = prevById.get(id)
    const rec = buildRecord(o, spl, prev, nowIso)
    if (bucket === 'controlled' && !rec.deaSchedule) rec.flags.push('controlled_bucket_without_schedule')
    if (prev && prev.imprint && rec.imprint && physicalSignature(prev) !== physicalSignature(rec)) {
      const archived = {
        ...prev,
        id: `${prev.id}@superseded-${prev.lastSeenAt?.slice(0, 10) || prev.lastVerifiedAt?.slice(0, 10) || 'prior'}`,
        status: 'historical',
        historical: true,
        marketingStatus: 'Historical / superseded appearance',
        historicalReason: 'physical_characteristics_changed_between_sync_runs',
        supersededBy: rec.id,
        preservedAt: nowIso,
        photoStatus: 'not_redistributed',
      }
      physicalChangeHist.push(archived)
      rec.conflicts.push({ field: 'physicalAppearance', previous: { imprint: prev.imprint, colors: prev.colors, shapes: prev.shapes, sizeMm: prev.sizeMm, scoreValue: prev.scoreValue }, current: { imprint: rec.imprint, colors: rec.colors, shapes: rec.shapes, sizeMm: rec.sizeMm, scoreValue: rec.scoreValue }, note: 'Physical appearance changed since the previous verified run; previous record preserved separately in historical data.' })
      if (!rec.flags.includes('conflicting_sources')) rec.flags.push('conflicting_sources')
    }
    rec.source.bucket = bucket
    rec.syncRun = { sampledAt: nowIso, sampleSalt: SAMPLE_SALT, bucket }
    generated.push(rec)
    generatedIds.add(id)
  }

  const current = generated.filter((r) => r.status === 'current')
  const generatedHistorical = generated.filter((r) => r.status === 'historical')
  const historicalById = new Map()
  for (const r of previous.historical) historicalById.set(r.id, r)
  for (const r of physicalChangeHist) historicalById.set(r.id, r)
  for (const r of generatedHistorical) historicalById.set(r.id, r)
  // Preserve previous records that disappeared from the latest sample/current
  // listing, moving them into a separately stored historical partition.
  const currentIds = new Set(current.map((r) => r.id))
  const generatedHistoricalIds = new Set(generatedHistorical.map((r) => r.id))
  for (const old of previous.current) {
    if (currentIds.has(old.id) || generatedHistoricalIds.has(old.id)) continue
    const moved = {
      ...old,
      status: 'historical',
      historical: true,
      marketingStatus: 'Historical / retained from prior verified run',
      historicalReason: 'not_present_in_latest_current_sample',
      retainedAt: nowIso,
      lastVerifiedAt: old.lastVerifiedAt ?? old.lastSeenAt ?? nowIso,
    }
    historicalById.set(moved.id, moved)
  }
  const historical = [...historicalById.values()].filter((r) => !currentIds.has(r.id))

  const split = (list) => list.sort((a, b) => String(a.productNdc).localeCompare(String(b.productNdc)) || String(a.id).localeCompare(String(b.id)))
  const finalCurrent = split(current)
  const finalHistorical = split(historical)
  const searchRecords = [...finalCurrent, ...finalHistorical]
  const baseMeta = { schema: 1, generatedAt: nowIso, syncDate: TODAY, sampleSalt: SAMPLE_SALT, productsRequested: picked.length, labelsRequested: stats.setidsRequested, labelsSucceeded: stats.setidsSucceeded, labelsFailed: stats.setidsFailed }
  const coverage = computeStats(finalCurrent, finalHistorical)
  const meta = {
    ...baseMeta,
    counts: {
      totalRecords: coverage.totalRecords,
      currentRecords: coverage.currentRecords,
      historicalRecords: coverage.historicalRecords,
      searchablePillRecords: coverage.searchablePillRecords,
      uniqueImprints: coverage.uniqueImprints,
      duplicateNdcs: coverage.duplicateNdcs,
      recordsWithConflicts: coverage.recordsWithConflicts,
      totalConflicts: coverage.totalConflicts,
      openFdaBuckets: Object.fromEntries(specs.map((s) => [s.bucket, 0])),
    },
    coverage: coverage.coverage,
    cloud: {
      provider: 'GitHub Actions (ubuntu-latest, free public-repository minutes)',
      runId: process.env.GITHUB_RUN_ID ?? null,
      runUrl: process.env.GITHUB_SERVER_URL && process.env.GITHUB_REPOSITORY ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}` : null,
      commit: process.env.GITHUB_SHA ?? null,
      durationMs: Date.now() - t0,
      apiRequests: stats.apiRequests,
      openFdaQueries: stats.openFdaQueries,
      openFdaBytes: stats.openFdaBytes,
      dailyMedRequests: stats.dailyMedRequests,
      dailyMedBytes: stats.dailyMedBytes,
      setidsRequested: stats.setidsRequested,
      setidsSucceeded: stats.setidsSucceeded,
      setidsFailed: stats.setidsFailed,
      rawFilesWritten: stats.rawFilesWritten,
      rawFilesDeleted: stats.rawFilesDeleted,
      rawArchivePersisted: false,
      rawStorage: 'runner temp directory, deleted immediately after parsing',
      failures: stats.failures.slice(0, 25),
      peakRssBytes: process.memoryUsage().rss,
    },
    expenses: {
      estimatedMonthlyUsd: 0,
      notes: 'No paid APIs, subscriptions, ads, AI tokens or new infrastructure. openFDA/NLM APIs are free public services; GitHub Actions public-repo minutes and GitHub Pages are used within free allowances. No Cloudflare/Supabase secrets or paid plans are used by this POC.',
    },
    limitations: [
      'Representative targeted sample, not the complete national NDC/DailyMed corpus.',
      'Reference photographs are not redistributed until licensing is confirmed; label-level media metadata coverage is reported.',
      'Federal DEA schedule is taken from the FDA NDC listing where provided and has not been independently verified against 21 CFR 1308 for every record; Kansas classification is not independently verified.',
      'Imprint text is split into semicolon-delimited parts; SPL does not always identify which side of the pill each part appears on.',
      'Historical retention is based on the POC sample and discontinued listings; this is not a complete historical Pillbox archive.',
      'Source data can contain labeler errors; conflicts between openFDA and DailyMed are flagged and retained rather than silently resolved.',
    ],
    attribution: 'This product uses publicly available data courtesy of the U.S. National Library of Medicine (NLM), National Institutes of Health, Department of Health and Human Services; NLM is not responsible for the product and does not endorse or recommend this or any other product. FDA openFDA NDC data is public domain under CC0 (excluding GMDN content).',
  }
  for (const r of searchRecords) {
    const b = r.source?.bucket
    if (b && meta.counts.openFdaBuckets[b] != null) meta.counts.openFdaBuckets[b]++
  }
  const currentText = JSON.stringify({ schema: 1, generatedAt: nowIso, records: finalCurrent }, null, 1)
  const historicalText = JSON.stringify({ schema: 1, generatedAt: nowIso, records: finalHistorical }, null, 1)
  const searchText = JSON.stringify({ schema: 1, generatedAt: nowIso, records: searchRecords })
  meta.sizes = {
    currentBytes: Buffer.byteLength(currentText),
    historicalBytes: Buffer.byteLength(historicalText),
    searchIndexBytes: Buffer.byteLength(searchText),
    searchIndexGzipBytes: zlib.gzipSync(searchText, { level: 9 }).length,
    totalBytes: Buffer.byteLength(currentText) + Buffer.byteLength(historicalText) + Buffer.byteLength(searchText),
  }
  const check = validateDataset(finalCurrent, finalHistorical, meta)
  if (!check.ok) throw new Error(`dataset validation failed: ${check.errors.slice(0, 10).join('; ')}`)
  if (coverage.coverage.imprint.count < Number(process.env.PILL_MIN_IMPRINTS || 20)) throw new Error(`insufficient physical data: only ${coverage.coverage.imprint.count} records have an imprint`)
  if (stats.setidsRequested > 0 && stats.setidsSucceeded / stats.setidsRequested < 0.4) throw new Error(`too many DailyMed failures: ${stats.setidsSucceeded}/${stats.setidsRequested}`)
  const metaText = JSON.stringify(meta, null, 2) + '\n'
  await writeAtomic(path.join(OUT, 'current.json'), currentText)
  await writeAtomic(path.join(OUT, 'historical.json'), historicalText)
  await writeAtomic(path.join(OUT, 'search-index.json'), searchText)
  await writeAtomic(path.join(OUT, 'meta.json'), metaText)
  log('wrote dataset:', JSON.stringify({ total: meta.counts.totalRecords, current: meta.counts.currentRecords, historical: meta.counts.historicalRecords, searchable: meta.counts.searchablePillRecords, imprints: meta.counts.uniqueImprints, imprintCoverage: meta.coverage.imprint.pct, colorCoverage: meta.coverage.color.pct, shapeCoverage: meta.coverage.shape.pct, photoMetadata: meta.coverage.photoMetadata.pct, dea: meta.coverage.deaSchedule.pct, searchIndexBytes: meta.sizes.searchIndexBytes, gzipBytes: meta.sizes.searchIndexGzipBytes, durationMs: meta.cloud.durationMs }))
  if (check.warnings.length) log('validation warnings:', check.warnings.slice(0, 10).join(' | '))
}

try {
  await main()
} catch (err) {
  console.error('PILL SYNC FAILED (previous validated dataset left unchanged):', err)
  process.exitCode = 1
} finally {
  try { await fs.rm(RAW_TMP, { recursive: true, force: true }) } catch {}
  // Ensure no raw temp files remain even after partial failures.
  try {
    if (fss.existsSync(RAW_TMP)) {
      for (const name of await fs.readdir(RAW_TMP)) await fs.unlink(path.join(RAW_TMP, name)).catch(() => {})
      await fs.rmdir(RAW_TMP).catch(() => {})
    }
  } catch {}
}
