import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { validateDataset, computeStats } from './lib/validate.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
let pass = 0, fail = 0
const check = (name, ok, detail = '') => { if (ok) { pass++; console.log('PASS ' + name) } else { fail++; console.log('FAIL ' + name + (detail ? ' — ' + detail : '')) } }

const rec = (id, fields = {}) => ({
  id: `ndc:${id}`, productNdc: id, brandName: 'Example', genericName: 'Example generic', dosageForm: 'TABLET',
  status: 'current', historical: false, colors: ['WHITE'], shapes: ['ROUND'], sizeMm: 8, imprint: 'EX 1', strength: '10 mg',
  activeIngredients: [], conflicts: [], flags: [], mediaRefs: [], source: { openFdaNdcUrl: 'https://api.fda.gov/x' }, lastVerifiedAt: '2027-01-01',
  ...fields,
})
const current = [rec('0001-0001'), rec('0001-0002', { dosageForm: 'CAPSULE', imprint: 'EX 2', deaSchedule: 'CIV' })]
const historical = [rec('0001-0003', { status: 'historical', historical: true, marketingEndDate: '2025-01-01', imprint: 'EX 3' })]
const meta = { counts: { totalRecords: 3, currentRecords: 2, historicalRecords: 1, searchablePillRecords: 3, uniqueImprints: 3, duplicateNdcs: 0 } }
const good = validateDataset(current, historical, meta)
check('accepts a valid current + historical solid oral dataset', good.ok && good.errors.length === 0, good.errors.join('; '))
check('rejects non-solid dosage forms (injection/cream/liquid)', !validateDataset([rec('0001-0009', { dosageForm: 'INJECTION, SOLUTION' })], [], { counts: { totalRecords: 1 } }).ok && !validateDataset([rec('0001-0010', { dosageForm: 'CREAM' })], [], { counts: { totalRecords: 1 } }).ok)
check('keeps liquid-filled capsules as valid solid oral dosage forms', validateDataset([rec('0001-0011', { dosageForm: 'CAPSULE, LIQUID FILLED' })], [], { counts: { totalRecords: 1, currentRecords: 1, historicalRecords: 0 } }).ok)
check('rejects duplicate record ids', !validateDataset([rec('0001-0001'), rec('0001-0001')], [], { counts: { totalRecords: 2, currentRecords: 2, historicalRecords: 0 } }).ok)
check('rejects malformed / missing medication name or NDC', !validateDataset([rec('0001-0001', { brandName: null, genericName: null })], [], { counts: { totalRecords: 1 } }).ok && !validateDataset([rec('bad ndc!')], [], { counts: { totalRecords: 1 } }).ok)
check('rejects meta count mismatches', !validateDataset(current, historical, { counts: { totalRecords: 99, currentRecords: 2, historicalRecords: 1 } }).ok)
const stats = computeStats(current, historical)
check('computes coverage, historical and unique imprint stats', stats.totalRecords === 3 && stats.currentRecords === 2 && stats.historicalRecords === 1 && stats.uniqueImprints === 3 && stats.coverage.imprint.pct === 100 && stats.coverage.deaSchedule.count === 1)
check('preserves conflicting records without treating conflicts as validation failure', (() => { const c = [rec('0001-0002', { conflicts: [{ field: 'brandName', openFda: 'A', dailyMed: 'B' }], flags: ['conflicting_sources'] })]; const v = validateDataset(c, [], { counts: { totalRecords: 1, currentRecords: 1, historicalRecords: 0 } }); const s = computeStats(c, []); return v.ok && s.recordsWithConflicts === 1 && s.totalConflicts === 1 })())

// Compact codec round-trip and derived-field checks.
const { encodeRecords, decodeIndex } = await import('../site/codec.mjs')
const coded = encodeRecords([
  rec('0001-0001', { federalSchedule: 'CIV', federalScheduleStatus: 'verified_match', federalScheduleBasis: 'ingredient match', federalLabelerAgreement: 'agree', kansasSchedule: 'CV', kansasScheduleStatus: 'verified_match', kansasScheduleBasis: 'precursor provision', sourceVariances: [{ field: 'brandName', openFda: 'Example', dailyMed: 'Ex', resolution: 'openfda_primary_brand_name', note: 'variant' }] }),
  rec('0001-0002', { imprint: 'EX 1', colors: ['WHITE', 'BLUE'], packageNdcs: ['0001-0002-01'], hasLabelMedia: true, mediaRefs: ['obverse.jpg'], source: { openFdaNdcUrl: 'https://api.fda.gov/x', dailyMedSetId: 'test-setid' } }),
], '2027-01-01T00:00:00.000Z')
const decoded = decodeIndex(JSON.parse(JSON.stringify(coded)))
check('compact codec round-trips records, classifications, variances and derives source links', decoded.length === 2 && decoded[0].federalSchedule === 'CIV' && decoded[0].kansasSchedule === 'CV' && decoded[0].sourceVariances.length === 1 && decoded[1].colors.length === 2 && decoded[1].source.dailyMedLabelUrl?.includes('setid=') && decoded[1].source.openFdaNdcUrl?.includes('0001-0002') && decoded[1].hasLabelMedia === true, JSON.stringify(decoded[0]).slice(0, 200))

// Dataset smoke check in CI after cloud sync.
try {
  const { loadPartition } = await import('./lib/load-data.mjs')
  const cur = await loadPartition('current.json')
  const hist = await loadPartition('historical.json')
  const m = JSON.parse(await fs.readFile(path.join(ROOT, 'site/data/meta.json'), 'utf8'))
  const v = validateDataset(cur, hist, m)
  check('committed POC dataset passes validation', v.ok, v.errors.slice(0, 3).join('; '))
  check('committed POC dataset has >=200 searchable records and both current/historical partitions', cur.length > 0 && hist.length > 0 && computeStats(cur, hist).searchablePillRecords >= 200)
} catch (err) {
  check('committed POC dataset available for validation', false, String(err.message ?? err))
}

console.log(`\nSYNC VALIDATION TESTS: ${pass} passed, ${fail} failed`)
process.exitCode = fail ? 1 : 0
