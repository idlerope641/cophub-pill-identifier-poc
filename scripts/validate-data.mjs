import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { validateDataset, computeStats } from './lib/validate.mjs'
import { decodeIndex } from '../site/codec.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DATA = path.join(ROOT, 'site', 'data')

async function readJson(name) {
  return JSON.parse(await fs.readFile(path.join(DATA, name), 'utf8'))
}
function recordsFrom(json) {
  if (Array.isArray(json)) return json
  if (json?.schema === 2) return decodeIndex(json)
  return json?.records ?? []
}

try {
  const curJson = await readJson('current.json')
  const histJson = await readJson('historical.json')
  const indexJson = await readJson('search-index.json')
  const meta = await readJson('meta.json')
  const errors = []
  const current = recordsFrom(curJson)
  const historical = recordsFrom(histJson)
  const indexRecords = recordsFrom(indexJson)
  const result = validateDataset(current, historical, meta)
  const stats = computeStats(current, historical)
  errors.push(...result.errors)
  if (!Array.isArray(indexRecords)) errors.push('search-index.json records missing')
  else if (indexRecords.length !== current.length + historical.length) errors.push(`search-index count ${indexRecords.length} != ${current.length + historical.length}`)
  else {
    // Codec / partition consistency: ids and status must survive round-trip.
    const ids = new Set(current.map((r) => r.id))
    for (const r of historical) ids.add(r.id)
    if (indexRecords.length !== ids.size) errors.push('search-index decoded ids mismatch')
    if (indexRecords.some((r) => !r.id || !r.productNdc)) errors.push('search-index decoded records missing id/NDC')
    if (indexJson.schema !== 2) errors.push(`search-index schema ${indexJson.schema} != 2`)
    if (meta?.mode === 'full-corpus-incremental' && !indexRecords.every((r) => r.federalScheduleStatus && r.kansasScheduleStatus)) errors.push('full-corpus records missing independent classification status')
  }
  if (meta?.sizes) {
    const sizes = {
      currentBytes: (await fs.stat(path.join(DATA, 'current.json'))).size,
      historicalBytes: (await fs.stat(path.join(DATA, 'historical.json'))).size,
      searchIndexBytes: (await fs.stat(path.join(DATA, 'search-index.json'))).size,
    }
    for (const [k, v] of Object.entries(sizes)) {
      if (meta.sizes[k] !== v) errors.push(`meta.sizes.${k}=${meta.sizes[k]} != actual ${v}`)
    }
    if (!Number.isFinite(meta.sizes.searchIndexGzipBytes) || meta.sizes.searchIndexGzipBytes <= 0) errors.push('meta.sizes.searchIndexGzipBytes missing')
  } else errors.push('meta.sizes missing')
  if (stats.coverage.imprint.count < 20) errors.push(`too few imprint records: ${stats.coverage.imprint.count}`)
  if (meta?.counts?.searchablePillRecords !== stats.searchablePillRecords) errors.push('searchablePillRecords mismatch')
  if (meta?.counts?.uniqueImprints !== stats.uniqueImprints) errors.push('uniqueImprints mismatch')
  if (meta?.counts?.duplicateNdcs !== 0) errors.push(`duplicateNdcs=${meta?.counts?.duplicateNdcs}`)
  if (meta?.counts?.totalRecords !== current.length + historical.length) errors.push('totalRecords mismatch')
  // Full-corpus invariants
  if (meta?.mode === 'full-corpus-incremental') {
    if (stats.coverage.imprint.count < 500) errors.push(`full-corpus imprint count unexpectedly low: ${stats.coverage.imprint.count}`)
    if (!meta.population || meta.population.uniqueEligibleProductNdcs < meta.counts.currentRecords) errors.push('population coverage metadata inconsistent')
    if (typeof meta.cloud?.fetchComplete !== 'boolean') errors.push('cloud.fetchComplete missing')
    if (meta.cloud.rawFilesWritten !== meta.cloud.rawFilesDeleted) errors.push(`raw temp files not fully deleted: ${meta.cloud.rawFilesDeleted}/${meta.cloud.rawFilesWritten}`)
    if (meta.counts.duplicateNdcs !== 0) errors.push('duplicate NDCs in full corpus')
    if (meta.coverage.federalScheduleVerified.count < 1) errors.push('no independently verified federal schedules')
    if (meta.coverage.kansasScheduleVerified.count < 1) errors.push('no independently verified Kansas schedules')
  }
  if (errors.length) {
    console.error('DATA VALIDATION FAILED:')
    for (const e of errors.slice(0, 40)) console.error(' - ' + e)
    process.exitCode = 1
  } else {
    console.log('PILL POC DATA VALIDATION PASSED')
    console.log(JSON.stringify({
      mode: meta.mode ?? 'sample',
      total: stats.totalRecords,
      current: stats.currentRecords,
      historical: stats.historicalRecords,
      searchable: stats.searchablePillRecords,
      uniqueImprints: stats.uniqueImprints,
      uniquePhysicalAppearances: meta.counts.uniquePhysicalAppearances,
      coverage: meta.coverage,
      unresolvedConflicts: meta.counts.totalConflicts,
      resolvedVariances: meta.counts.resolvedSourceVariances ?? 0,
      sizes: meta.sizes,
      fetchComplete: meta.cloud?.fetchComplete,
      pendingLabels: meta.cloud?.pendingLabelSetIds,
      syncDate: meta.syncDate,
    }, null, 2))
    if (result.warnings.length) console.log('Warnings:', result.warnings.slice(0, 20))
  }
} catch (err) {
  console.error('DATA VALIDATION FAILED:', err)
  process.exitCode = 1
}
