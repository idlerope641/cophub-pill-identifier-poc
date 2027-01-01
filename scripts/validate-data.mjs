import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { validateDataset, computeStats } from './lib/validate.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DATA = path.join(ROOT, 'site', 'data')

async function readJson(name) {
  return JSON.parse(await fs.readFile(path.join(DATA, name), 'utf8'))
}

try {
  const current = (await readJson('current.json')).records
  const historical = (await readJson('historical.json')).records
  const searchIndex = await readJson('search-index.json')
  const meta = await readJson('meta.json')
  const result = validateDataset(current, historical, meta)
  const stats = computeStats(current, historical)
  const errors = [...result.errors]
  if (!Array.isArray(searchIndex.records)) errors.push('search-index.json records missing')
  else if (searchIndex.records.length !== current.length + historical.length) errors.push(`search-index count ${searchIndex.records.length} != ${current.length + historical.length}`)
  if (meta?.sizes) {
    const sizes = {
      currentBytes: (await fs.stat(path.join(DATA, 'current.json'))).size,
      historicalBytes: (await fs.stat(path.join(DATA, 'historical.json'))).size,
      searchIndexBytes: (await fs.stat(path.join(DATA, 'search-index.json'))).size,
    }
    for (const [k, v] of Object.entries(sizes)) {
      if (meta.sizes[k] !== v) errors.push(`meta.sizes.${k}=${meta.sizes[k]} != actual ${v}`)
    }
  } else errors.push('meta.sizes missing')
  if (stats.coverage.imprint.count < 20) errors.push(`too few imprint records: ${stats.coverage.imprint.count}`)
  if (meta?.counts?.searchablePillRecords !== stats.searchablePillRecords) errors.push('searchablePillRecords mismatch')
  if (meta?.counts?.uniqueImprints !== stats.uniqueImprints) errors.push('uniqueImprints mismatch')
  if (errors.length) {
    console.error('DATA VALIDATION FAILED:')
    for (const e of errors.slice(0, 30)) console.error(' - ' + e)
    process.exitCode = 1
  } else {
    console.log('PILL POC DATA VALIDATION PASSED')
    console.log(JSON.stringify({
      total: stats.totalRecords,
      current: stats.currentRecords,
      historical: stats.historicalRecords,
      searchable: stats.searchablePillRecords,
      uniqueImprints: stats.uniqueImprints,
      coverage: stats.coverage,
      duplicateNdcs: stats.duplicateNdcs,
      recordsWithConflicts: stats.recordsWithConflicts,
      sizes: meta.sizes,
      syncDate: meta.syncDate,
    }, null, 2))
    if (result.warnings.length) console.log('Warnings:', result.warnings.slice(0, 20))
  }
} catch (err) {
  console.error('DATA VALIDATION FAILED:', err)
  process.exitCode = 1
}
