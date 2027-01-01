// Compact dictionary-coded dataset codec shared by the cloud pipeline, tests and browser.
// The on-disk/offline index stores column arrays and a string dictionary instead of
// tens of thousands of verbose objects with repeated keys and URLs. decodeIndex()
// restores the full UI record shape in memory; nothing is persisted to a server.

export const SCHEMA_VERSION = 2

export const FLAG_NAMES = [
  'missing_imprint',
  'missing_color',
  'missing_shape',
  'missing_size',
  'missing_physical_characteristics',
  'no_dailymed_physical_characteristics',
  'historical_record',
  'conflicting_sources',
  'controlled_schedule_conflict',
  'labeler_schedule_unmatched',
  'physical_characteristics_changed',
  'duplicate_ndc_listing',
  'dailymed_label_unavailable',
  'missing_strength',
  'pending_dailymed_fetch',
]

const FLAG_INDEX = Object.fromEntries(FLAG_NAMES.map((f, i) => [f, i]))

const DEFAULTS = {
  photoStatus: 'not_redistributed',
  photoNote: 'Reference photography is not redistributed in this POC; use the official DailyMed source link. See licensing findings for details.',
  kansasScheduleNote: 'Independently matched against official Kansas statutes where marked; verify current K.S.A. 65-4101 et seq. before relying on a state classification. This is not legal advice.',
}

function maskFlags(flags) {
  let mask = 0
  for (const f of flags ?? []) if (FLAG_INDEX[f] != null) mask |= (1 << FLAG_INDEX[f])
  return mask
}
function flagsFromMask(mask) {
  const out = []
  for (let i = 0; i < FLAG_NAMES.length; i++) if (mask & (1 << i)) out.push(FLAG_NAMES[i])
  return out
}

export function encodeRecords(records, generatedAt) {
  const dict = []
  const dictIndex = new Map()
  const di = (v) => {
    if (v == null || v === '') return 0
    const s = String(v)
    let i = dictIndex.get(s)
    if (i == null) {
      dict.push(s)
      i = dict.length
      dictIndex.set(s, i)
    }
    return i
  }
  const ds = (idx) => (idx ? dict[idx - 1] : null)
  const rows = records.map((r) => {
    const ing = (r.activeIngredients ?? []).map((x) => [di(x.name), di(x.strength)])
    const colors = (r.colors ?? []).map(di)
    const shapes = (r.shapes ?? []).map(di)
    const pkg = (r.packageNdcs ?? []).join(',')
    const media = (r.mediaRefs ?? []).join('|')
    const unii = (r.unii ?? []).join(',')
    return [
      r.productNdc ?? '', // 0
      di(r.brandName), // 1
      di(r.genericName), // 2
      di(r.labelerName), // 3
      ing, // 4
      di(r.strength), // 5
      di(r.dosageForm), // 6
      di((r.route ?? []).join(', ')), // 7
      di(r.productType), // 8
      di(r.marketingCategory), // 9
      di(r.marketingStartDate), // 10
      di(r.marketingEndDate), // 11
      di(r.listingExpirationDate), // 12
      r.status === 'historical' || r.historical ? 1 : 0, // 13
      di(r.marketingStatus), // 14
      di(r.historicalReason), // 15
      r.imprint ?? null, // 16
      colors, // 17
      shapes, // 18
      r.sizeMm == null ? null : r.sizeMm, // 19
      r.scoreValue == null ? null : r.scoreValue, // 20
      r.rxcui ?? null, // 21
      unii || null, // 22
      di(r.deaSchedule), // 23
      r.federalSchedule ?? null, // 24
      di(r.federalScheduleStatus), // 25
      di(r.federalScheduleBasis), // 26
      di(r.federalLabelerAgreement), // 27
      r.kansasSchedule ?? null, // 28
      di(r.kansasScheduleStatus), // 29
      di(r.kansasScheduleBasis), // 30
      r.hasLabelMedia ? 1 : 0, // 31
      media || null, // 32
      r.source?.dailyMedSetId ?? null, // 33
      di(r.sourcePublishedDate), // 34
      di(String(r.firstSeenAt ?? '').slice(0, 10)), // 35
      di(String(r.lastVerifiedAt ?? '').slice(0, 10)), // 36
      maskFlags(r.flags), // 37
      pkg, // 38
      r.conflicts ?? [], // 39
      r.sourceVariances ?? [], // 40
      di(r.source?.bucket), // 41
    ]
  })
  return { schema: SCHEMA_VERSION, generatedAt, dictionary: dict, records: rows }
}

function decodeRow(dict, row) {
  const ds = (idx) => (idx ? dict[idx - 1] : null)
  const productNdc = row[0]
  const setid = row[33] || null
  const rxcui = row[21] || null
  const status = row[13] ? 'historical' : 'current'
  const firstSeenDay = ds(row[35])
  const lastVerifiedDay = ds(row[36])
  const lastVerifiedAt = lastVerifiedDay || null
  const dateIso = (d) => (d ? `${d}T00:00:00.000Z` : null)
  const colors = (row[17] ?? []).map(ds).filter(Boolean)
  const shapes = (row[18] ?? []).map(ds).filter(Boolean)
  const activeIngredients = (row[4] ?? []).map(([ni, si]) => ({ name: ds(ni), strength: ds(si) })).filter((x) => x.name)
  const packageNdcs = row[38] ? String(row[38]).split(',').filter(Boolean) : []
  const mediaRefs = row[32] ? String(row[32]).split('|').filter(Boolean) : []
  const unii = row[22] ? String(row[22]).split(',').filter(Boolean) : []
  const flags = flagsFromMask(row[37] ?? 0)
  if (!row[16] && !flags.includes('missing_imprint')) flags.push('missing_imprint')
  if (!colors.length && !flags.includes('missing_color')) flags.push('missing_color')
  if (!shapes.length && !flags.includes('missing_shape')) flags.push('missing_shape')
  if (row[19] == null && !flags.includes('missing_size')) flags.push('missing_size')
  if (!row[24] && !row[23] && flags.includes('labeler_schedule_unmatched')) { /* keep */ }
  const rec = {
    id: `ndc:${productNdc}`,
    productNdc,
    packageNdcs,
    brandName: ds(row[1]) || null,
    genericName: ds(row[2]) || null,
    labelerName: ds(row[3]) || null,
    activeIngredients,
    strength: ds(row[5]) || null,
    dosageForm: ds(row[6]) || null,
    route: ds(row[7]) ? ds(row[7]).split(', ').filter(Boolean) : [],
    productType: ds(row[8]) || null,
    prescriptionStatus: /OTC/i.test(ds(row[8]) ?? '') ? 'OTC' : /PRESCRIPTION/i.test(ds(row[8]) ?? '') ? 'Prescription' : null,
    marketingCategory: ds(row[9]) || null,
    marketingStatus: ds(row[14]) || (status === 'historical' ? 'Historical / discontinued' : 'Current'),
    status,
    historical: status === 'historical',
    historicalReason: ds(row[15]) || null,
    marketingStartDate: ds(row[10]) || null,
    marketingEndDate: ds(row[11]) || null,
    listingExpirationDate: ds(row[12]) || null,
    imprint: row[16] || null,
    imprintParts: row[16] ? String(row[16]).split(/[;|/]+/).map((s) => s.trim()).filter(Boolean) : [],
    imprintCompact: row[16] ? String(row[16]).toUpperCase().replace(/[^A-Z0-9]+/g, '') : '',
    imprintTokens: row[16] ? String(row[16]).toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean) : [],
    colors,
    shapes,
    sizeMm: row[19] == null ? null : row[19],
    scoreValue: row[20] == null ? null : row[20],
    scoring: row[20] == null ? null : row[20] <= 1 ? 'Not scored' : `Scored (${row[20]})`,
    rxcui,
    unii,
    deaSchedule: ds(row[23]) || null,
    federalSchedule: row[24] || null,
    federalScheduleStatus: ds(row[25]) || 'not_matched_in_official_source',
    federalScheduleBasis: ds(row[26]) || null,
    federalLabelerAgreement: ds(row[27]) || null,
    kansasSchedule: row[28] || null,
    kansasScheduleStatus: ds(row[29]) || 'not_matched_in_official_source',
    kansasScheduleBasis: ds(row[30]) || null,
    kansasScheduleNote: DEFAULTS.kansasScheduleNote,
    mediaRefs,
    hasLabelMedia: !!row[31],
    photoStatus: DEFAULTS.photoStatus,
    photoNote: DEFAULTS.photoNote,
    conflicts: row[39] ?? [],
    sourceVariances: row[40] ?? [],
    flags,
    source: {
      openFdaNdcUrl: `https://api.fda.gov/drug/ndc.json?search=product_ndc:%22${encodeURIComponent(productNdc)}%22`,
      openFdaApi: 'https://open.fda.gov/apis/drug/ndc/',
      dailyMedSetId: setid,
      dailyMedLabelUrl: setid ? `https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=${encodeURIComponent(setid)}` : null,
      dailyMedMediaApiUrl: setid ? `https://dailymed.nlm.nih.gov/dailymed/services/v2/spls/${encodeURIComponent(setid)}/media.json` : null,
      rxNormUrl: rxcui ? `https://mor.nlm.nih.gov/RxNav/search?searchBy=RXCUI&searchTerm=${encodeURIComponent(rxcui)}` : null,
      deaScheduleUrl: 'https://www.ecfr.gov/current/title-21/chapter-II/part-1308',
      federalScheduleUrl: 'https://www.ecfr.gov/current/title-21/part-1308',
      kansasScheduleUrl: 'https://www.ksrevisor.org/statutes/chapters/ch65/',
      openFdaExportUrl: 'https://api.fda.gov/download.json',
      sourcePublishedDate: ds(row[34]) || null,
      sourceRetrievedAt: dateIso(lastVerifiedDay),
      bucket: ds(row[41]) || null,
    },
    sourcePublishedDate: ds(row[34]) || null,
    firstSeenAt: dateIso(firstSeenDay),
    lastVerifiedAt: dateIso(lastVerifiedDay),
    lastSeenAt: dateIso(lastVerifiedDay),
  }
  return rec
}

export function decodeIndex(index) {
  if (!index) throw new Error('Search index is empty or malformed.')
  if (index.schema === SCHEMA_VERSION && Array.isArray(index.records) && Array.isArray(index.dictionary)) {
    const dict = index.dictionary
    return index.records.map((row) => decodeRow(dict, row))
  }
  if (Array.isArray(index.records)) return index.records // legacy object format
  throw new Error('Unsupported search index schema.')
}

export function decodeRecordAt(index, rowIndex) {
  return decodeRow(index.dictionary, index.records[rowIndex])
}
