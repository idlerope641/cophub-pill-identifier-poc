import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createPillSearch, normalizeImprint } from '../site/search.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
let pass = 0
let fail = 0
function check(name, ok, detail = '') {
  if (ok) { pass++; console.log('PASS ' + name) }
  else { fail++; console.log('FAIL ' + name + (detail ? ' — ' + detail : '')) }
}

const base = {
  packageNdcs: [], activeIngredients: [{ name: 'LISINOPRIL', strength: '10 mg/1' }], strength: 'LISINOPRIL 10 mg/1',
  dosageForm: 'TABLET', route: ['ORAL'], productType: 'HUMAN PRESCRIPTION DRUG', prescriptionStatus: 'Prescription',
  marketingCategory: 'NDA', marketingStatus: 'Current', status: 'current', historical: false,
  marketingStartDate: '2020-01-01', marketingEndDate: null, listingExpirationDate: null,
  sizeMm: 8, scoreValue: 2, scoring: 'Scored (2)', rxcui: '314076', unii: [], deaSchedule: null,
  kansasSchedule: null, kansasScheduleStatus: 'not_independently_verified', kansasScheduleNote: '',
  mediaRefs: [], hasLabelMedia: false, photoStatus: 'not_redistributed', photoNote: '',
  packaging: [], conflicts: [], flags: [], firstSeenAt: '2026-01-01T00:00:00Z', lastVerifiedAt: '2027-01-01T00:00:00Z', lastSeenAt: '2027-01-01T00:00:00Z',
  sourcePublishedDate: '2026-12-01', source: { openFdaNdcUrl: 'https://api.fda.gov/example', dailyMedLabelUrl: 'https://dailymed.nlm.nih.gov/example' },
}
function rec(id, fields) {
  const imprint = fields.imprint ?? null
  const norm = normalizeImprint(imprint)
  return {
    ...base, ...fields, id: `ndc:${id}`, productNdc: id, brandName: fields.brandName ?? null, genericName: fields.genericName ?? null,
    labelerName: fields.labelerName ?? null, colors: fields.colors ?? [], shapes: fields.shapes ?? [],
    imprint, imprintParts: fields.imprintParts ?? (imprint ? imprint.split(/[;|/]+/).map((s) => s.trim()).filter(Boolean) : []),
    imprintCompact: norm.compact, imprintTokens: norm.tokens,
  }
}
const records = [
  rec('0001-0001', { brandName: 'Example A', genericName: 'Lisinopril', labelerName: 'Example Pharma', imprint: 'M367;10', colors: ['WHITE'], shapes: ['ROUND'], sizeMm: 8, scoreValue: 2, deaSchedule: null, status: 'current' }),
  rec('0001-0002', { brandName: 'Example B', genericName: 'Amlodipine', labelerName: 'Other Labs', imprint: 'M387;10', colors: ['WHITE'], shapes: ['ROUND'], sizeMm: 9, scoreValue: 1, deaSchedule: 'CIV', status: 'current' }),
  rec('0001-0003', { brandName: 'Example C', genericName: 'Metformin', labelerName: 'Example Pharma', imprint: 'ABC 123', colors: ['BLUE'], shapes: ['OVAL'], sizeMm: 12, scoreValue: 1, deaSchedule: null, status: 'current' }),
  rec('0001-0004', { brandName: 'Old Example', genericName: 'Discontinued Drug', labelerName: 'Old Labs', imprint: 'OLD 45', colors: ['PINK'], shapes: ['CAPSULE'], sizeMm: 15, scoreValue: 1, deaSchedule: 'CII', status: 'historical', historical: true }),
  rec('0001-0005', { brandName: 'Example D', genericName: 'Lisinopril', labelerName: 'Example Pharma', imprint: 'ZESTRIL;130', imprintParts: ['ZESTRIL', '130'], colors: ['PINK'], shapes: ['CAPSULE'], sizeMm: 8, scoreValue: 2, deaSchedule: null, status: 'current' }),
]
const engine = createPillSearch(records)

check('exact single-side imprint', (() => { const r = engine.search({ imprint1: 'M367' }); return r.results[0]?.record.productNdc === '0001-0001' && r.results[0]?.matchType === 'exact' && r.exactCount === 1 })())
check('case-insensitive exact imprint', (() => { const r = engine.search({ imprint1: 'm367' }); return r.results[0]?.record.productNdc === '0001-0001' && r.results[0]?.matchType === 'exact' })())
check('punctuation/spacing variation exact imprint', (() => { const r = engine.search({ imprint1: '  m 367 / 10 ' }); return r.results[0]?.record.productNdc === '0001-0001' && r.results[0]?.matchType === 'exact' })())
check('two-side exact imprint', (() => { const r = engine.search({ imprint1: 'M367', imprint2: '10' }); return r.results[0]?.record.productNdc === '0001-0001' && r.results[0]?.matchType === 'exact' })())
check('reversed side order remains exact', (() => { const r = engine.search({ imprint1: '10', imprint2: 'M367' }); return r.results[0]?.record.productNdc === '0001-0001' && r.results[0]?.matchType === 'exact' })())
check('reversed single-string order remains exact', (() => { const r = engine.search({ imprint1: '10 M367' }); return r.results[0]?.record.productNdc === '0001-0001' && r.results[0]?.matchType === 'exact' })())
check('partial imprint is approximate, not exact', (() => { const r = engine.search({ imprint1: 'M36' }); const m = r.results.find((x) => x.record.productNdc === '0001-0001'); return m && m.matchType === 'approximate' && /partial/i.test(m.approxReason) && r.exactCount === 0 })())
check('transcription ambiguity O/0 I/1 B/8 S/5 is approximate, not exact', (() => {
  const r = engine.search({ imprint1: 'M3B7' })
  const m = r.results.find((x) => x.record.productNdc === '0001-0002')
  return m && m.matchType === 'approximate' && /transcription ambiguity/i.test(m.approxReason) && r.exactCount === 0
})())
check('partial/approximate never outranks exact', (() => {
  const r = engine.search({ imprint1: 'M367' })
  return r.results[0]?.matchType === 'exact'
})())
check('physical filters narrow exact matches (color/shape/size/scoring)', (() => {
  const r = engine.search({ imprint1: 'M367', color: 'WHITE', shape: 'ROUND', sizeMin: 7, sizeMax: 9, scoring: 'scored' })
  return r.total === 1 && r.results[0].record.productNdc === '0001-0001'
})())
check('conflicting physical filter excludes nonmatching exact result', (() => {
  const r = engine.search({ imprint1: 'M367', color: 'BLUE' })
  return r.total === 0
})())
check('manufacturer filter works with name search', (() => {
  const r = engine.search({ name: 'example a', manufacturer: 'Example Pharma' })
  return r.total === 1 && r.results[0].record.productNdc === '0001-0001' && r.results[0].matchType === 'name'
})())
check('controlled schedule filter works (scheduled/CIV/none)', (() => {
  const scheduled = engine.search({ schedule: 'scheduled' })
  const civ = engine.search({ schedule: 'CIV' })
  const none = engine.search({ schedule: 'none' })
  return scheduled.total === 2 && civ.total === 1 && civ.results[0].record.productNdc === '0001-0002' && none.total === 3
})())
check('record status filter distinguishes current vs historical', (() => {
  const hist = engine.search({ status: 'historical' })
  const cur = engine.search({ status: 'current' })
  return hist.total === 1 && hist.results[0].record.productNdc === '0001-0004' && cur.total === 4
})())
check('name search finds generic and brand partial names', (() => {
  const a = engine.search({ name: 'metfor' })
  const b = engine.search({ name: 'Example D' })
  return a.results.some((x) => x.record.productNdc === '0001-0003') && b.results[0]?.record.productNdc === '0001-0005'
})())
check('empty criteria returns no results', (() => { const r = engine.search({}); return r.total === 0 && r.results.length === 0 })())
check('pagination preserves total and returns pages', (() => {
  const p1 = engine.search({ schedule: 'none', pageSize: 1, page: 1 })
  const p2 = engine.search({ schedule: 'none', pageSize: 1, page: 2 })
  return p1.total === 3 && p1.results.length === 1 && p1.hasMore === true && p2.results.length === 1 && p2.results[0].record.productNdc !== p1.results[0].record.productNdc
})())
check('ZESTRIL side sequence / reverse exact matching', (() => {
  const a = engine.search({ imprint1: 'ZESTRIL', imprint2: '130' })
  const b = engine.search({ imprint1: '130', imprint2: 'ZESTRIL' })
  const c = engine.search({ imprint1: 'ZESTRIL 130' })
  return a.results[0]?.record.productNdc === '0001-0005' && a.results[0]?.matchType === 'exact' &&
    b.results[0]?.record.productNdc === '0001-0005' && b.results[0]?.matchType === 'exact' &&
    c.results[0]?.record.productNdc === '0001-0005' && c.results[0]?.matchType === 'exact'
})())

// Optional dataset smoke checks (runs in CI after the cloud sync step).
try {
  const { loadPartition } = await import('./lib/load-data.mjs')
  const current = await loadPartition('current.json')
  const historical = await loadPartition('historical.json')
  const all = [...current, ...historical]
  if (all.length) {
    const full = createPillSearch(all)
    const imprintRecords = all.filter((r) => r.imprint && String(r.imprint).replace(/[^A-Za-z0-9]+/g, '').length >= 4).slice(0, 50)
    const failures = []
    for (const r of imprintRecords) {
      const out = full.search({ imprint1: r.imprint, pageSize: 50 })
      const hit = out.results.find((x) => x.record.id === r.id && x.matchType === 'exact')
      if (!hit) failures.push(`${r.productNdc} ${r.imprint}`)
    }
    check(`dataset smoke: exact imprint self-search for ${imprintRecords.length} records`, imprintRecords.length > 0 && failures.length === 0, failures.slice(0, 3).join(' | '))
    check('dataset contains only solid oral dosage forms and no duplicate ids', (() => {
      const ids = new Set(all.map((r) => r.id))
      return ids.size === all.length && all.every((r) => /\b(TABLET|CAPSULE|CAPLET|PILL|LOZENGE)\b/i.test(r.dosageForm ?? ''))
    })())
  }
} catch {}

console.log(`\nSEARCH ENGINE TESTS: ${pass} passed, ${fail} failed`)
process.exitCode = fail ? 1 : 0
