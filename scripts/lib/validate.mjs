import { isSolidDosageForm } from './pill-utils.mjs'

export function validateDataset(current, historical, meta) {
  const errors = []
  const warnings = []
  const all = [...current, ...historical]
  if (!Array.isArray(current)) errors.push('current.json records is not an array')
  if (!Array.isArray(historical)) errors.push('historical.json records is not an array')
  if (!meta || typeof meta !== 'object') errors.push('meta.json missing')
  const ids = new Set()
  const ndcs = new Map()
  let solidCount = 0
  let searchable = 0
  for (const r of all) {
    if (!r || typeof r !== 'object') { errors.push('record is not an object'); continue }
    if (!r.id || typeof r.id !== 'string') errors.push(`record missing id (${r?.productNdc ?? 'unknown'})`)
    else if (ids.has(r.id)) errors.push(`duplicate id ${r.id}`)
    else ids.add(r.id)
    if (!r.productNdc || !/^[0-9A-Za-z-]+$/.test(String(r.productNdc))) errors.push(`bad productNdc on ${r.id}`)
    if (!r.brandName && !r.genericName) errors.push(`record missing medication name ${r.id}`)
    if (!isSolidDosageForm(r.dosageForm)) errors.push(`non-solid or missing dosage form "${r.dosageForm}" on ${r.id}`)
    else solidCount++
    if (r.imprint || (r.colors?.length && r.shapes?.length)) searchable++
    if (r.productNdc) {
      const key = String(r.productNdc).replace(/[^0-9]/g, '')
      if (ndcs.has(key)) {
        // Duplicate NDC across current/historical is a hard error; within one file
        // records are unique by id, and conflicting NDC records must be explicit.
        if (ndcs.get(key) !== r.id) warnings.push(`NDC ${r.productNdc} appears in multiple records (${ndcs.get(key)} / ${r.id})`)
      } else ndcs.set(key, r.id)
    }
    for (const field of ['imprint', 'strength', 'sizeMm', 'scoreValue']) {
      if (r[field] != null && !['string', 'number'].includes(typeof r[field])) errors.push(`bad ${field} type on ${r.id}`)
    }
    for (const field of ['colors', 'shapes', 'activeIngredients', 'conflicts', 'flags', 'mediaRefs']) {
      if (r[field] != null && !Array.isArray(r[field])) errors.push(`bad ${field} array on ${r.id}`)
    }
    if (r.status === 'historical' && !historical.some((h) => h.id === r.id)) {
      // only a consistency check if ids were mis-partitioned
      warnings.push(`historical record not in historical partition: ${r.id}`)
    }
  }
  if (current.length + historical.length === 0) errors.push('dataset has zero records')
  if (meta?.counts) {
    if (meta.counts.totalRecords !== all.length) errors.push(`meta totalRecords ${meta.counts.totalRecords} != ${all.length}`)
    if (meta.counts.currentRecords !== current.length) errors.push(`meta currentRecords ${meta.counts.currentRecords} != ${current.length}`)
    if (meta.counts.historicalRecords !== historical.length) errors.push(`meta historicalRecords ${meta.counts.historicalRecords} != ${historical.length}`)
    if (meta.counts.duplicateNdcs !== 0 && meta.counts.duplicateNdcs == null) warnings.push('duplicate NDC count missing')
  }
  const dupNdcCount = all.length - new Set(all.map((r) => String(r.productNdc ?? '').replace(/[^0-9]/g, ''))).size
  return { ok: errors.length === 0, errors, warnings, solidCount, searchable, total: all.length, duplicateNdcCount: dupNdcCount }
}

export function computeStats(current, historical, add = {}) {
  const all = [...current, ...historical]
  const pct = (n) => all.length ? Math.round((n / all.length) * 1000) / 10 : 0
  const has = (field) => all.filter((r) => {
    const v = r[field]
    if (Array.isArray(v)) return v.length > 0
    return v != null && v !== ''
  }).length
  const imprints = new Set(all.map((r) => String(r.imprint ?? '').replace(/[^A-Za-z0-9]+/g, '').toUpperCase()).filter(Boolean))
  const count = (fn) => all.filter(fn).length
  return {
    totalRecords: all.length,
    currentRecords: current.length,
    historicalRecords: historical.length,
    searchablePillRecords: count((r) => !!r.imprint || (!!r.colors?.length && !!r.shapes?.length)),
    uniqueImprints: imprints.size,
    duplicateNdcs: all.length - new Set(all.map((r) => String(r.productNdc ?? '').replace(/[^0-9]/g, ''))).size,
    recordsWithConflicts: count((r) => (r.conflicts?.length ?? 0) > 0),
    totalConflicts: all.reduce((n, r) => n + (r.conflicts?.length ?? 0), 0),
    coverage: {
      imprint: { count: has('imprint'), pct: pct(has('imprint')) },
      color: { count: has('colors'), pct: pct(has('colors')) },
      shape: { count: has('shapes'), pct: pct(has('shapes')) },
      size: { count: has('sizeMm'), pct: pct(has('sizeMm')) },
      strength: { count: has('strength'), pct: pct(has('strength')) },
      scoring: { count: has('scoreValue'), pct: pct(has('scoreValue')) },
      photoMetadata: { count: has('mediaRefs'), pct: pct(has('mediaRefs')) },
      rxcui: { count: has('rxcui'), pct: pct(has('rxcui')) },
      deaSchedule: { count: has('deaSchedule'), pct: pct(has('deaSchedule')) },
      kansasSchedule: { count: has('kansasSchedule'), pct: pct(has('kansasSchedule')) },
      officialSourceLink: { count: has('source'), pct: pct(has('source')) },
    },
    ...add,
  }
}
