// Deterministic, dependency-free pill identification search engine.
// Pure ESM so the same code runs in browsers, Node tests and cloud validation.
// Visual matches are reference candidates, never confirmed chemical identities.

const COLOR_FILTERS = new Set(['WHITE', 'BLUE', 'PINK', 'YELLOW', 'ORANGE', 'GREEN', 'BROWN'])
const SHAPE_FILTERS = new Set(['ROUND', 'OVAL', 'CAPSULE', 'OBLONG', 'SQUARE', 'TRIANGLE', 'DIAMOND'])

export function normalizeText(value) {
  return String(value ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

export function normalizeImprint(value) {
  const raw = String(value ?? '').toUpperCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  const tokens = raw.split(/[^A-Z0-9]+/).map((t) => t.trim()).filter(Boolean)
  return {
    raw: raw.replace(/\s+/g, ' ').trim(),
    compact: raw.replace(/[^A-Z0-9]+/g, ''),
    tokens,
    folded: raw.replace(/[^A-Z0-9]+/g, '').replace(/O/g, '0').replace(/I/g, '1').replace(/B/g, '8').replace(/S/g, '5'),
  }
}

function tokenMultisetKey(tokens) {
  return [...tokens].sort().join('\u0001')
}

function unique(arr) { return [...new Set(arr)] }

function splitImprintParts(record) {
  if (Array.isArray(record.imprintParts) && record.imprintParts.length) return record.imprintParts.map((p) => String(p).trim()).filter(Boolean)
  if (!record.imprint) return []
  return unique(String(record.imprint).split(/[;|/]+/).map((s) => s.trim()).filter(Boolean))
}

function sequencesOf(tokens) {
  const out = new Set()
  const n = tokens.length
  for (let i = 0; i < n; i++) {
    let s = ''
    for (let j = i; j < n; j++) {
      s += tokens[j]
      if (s) out.add(s)
    }
  }
  // Reversed contiguous sequences support reversed imprint order.
  const rev = [...tokens].reverse()
  for (let i = 0; i < rev.length; i++) {
    let s = ''
    for (let j = i; j < rev.length; j++) {
      s += rev[j]
      if (s) out.add(s)
    }
  }
  return out
}

export function prepareRecord(record) {
  const parts = splitImprintParts(record)
  const fullNorm = normalizeImprint(record.imprint ?? '')
  const allTokens = fullNorm.tokens.length
    ? fullNorm.tokens
    : parts.flatMap((p) => normalizeImprint(p).tokens)
  const imprintTokens = unique([
    ...(record.imprintTokens ?? []),
    ...parts.flatMap((p) => normalizeImprint(p).tokens),
    ...fullNorm.tokens,
  ])
  const fullCompact = fullNorm.compact || String(record.imprintCompact ?? '').toUpperCase()
  const sequences = new Set(sequencesOf(imprintTokens))
  if (fullCompact) sequences.add(fullCompact)
  for (const p of parts) {
    const c = normalizeImprint(p).compact
    if (c) sequences.add(c)
  }
  const partCompacts = new Set(parts.map((p) => normalizeImprint(p).compact).filter(Boolean))
  const nameParts = [
    record.brandName, record.genericName, record.labelerName,
    ...(record.activeIngredients ?? []).map((x) => x?.name),
  ].filter(Boolean)
  const nameText = normalizeText(nameParts.join(' '))
  const nameTokens = unique(nameText.split(' ').filter(Boolean))
  const brandText = normalizeText(record.brandName ?? '')
  const genericText = normalizeText(record.genericName ?? '')
  return {
    record,
    parts,
    fullCompact,
    imprintTokens,
    tokenKey: tokenMultisetKey(allTokens),
    foldedFull: normalizeImprint(record.imprint ?? '').folded,
    foldedTokens: new Set(imprintTokens.map((t) => normalizeImprint(t).folded)),
    sequences,
    partCompacts,
    nameText,
    nameTokens,
    brandText,
    genericText,
    labelerNorm: normalizeText(record.labelerName ?? ''),
    colors: (record.colors ?? []).map((c) => String(c).toUpperCase()),
    shapes: (record.shapes ?? []).map((s) => String(s).toUpperCase()),
    sizeMm: record.sizeMm == null ? null : Number(record.sizeMm),
    scoreValue: record.scoreValue == null ? null : Number(record.scoreValue),
    deaSchedule: record.deaSchedule ? String(record.deaSchedule).toUpperCase() : null,
    federalSchedule: record.federalSchedule ? String(record.federalSchedule).toUpperCase() : null,
    kansasSchedule: record.kansasSchedule ? String(record.kansasSchedule).toUpperCase() : null,
    scheduleValue: record.federalSchedule ? String(record.federalSchedule).toUpperCase() : record.deaSchedule ? String(record.deaSchedule).toUpperCase() : null,
    status: record.status === 'historical' || record.historical ? 'historical' : 'current',
  }
}

function recordMatchesColor(pr, color) {
  if (!color) return true
  const c = String(color).toUpperCase()
  if (c === 'OTHER') return pr.colors.some((x) => !COLOR_FILTERS.has(x)) || pr.colors.includes('OTHER')
  return pr.colors.includes(c)
}

function recordMatchesShape(pr, shape) {
  if (!shape) return true
  const s = String(shape).toUpperCase()
  if (s === 'OTHER') return pr.shapes.some((x) => !SHAPE_FILTERS.has(x)) || pr.shapes.includes('OTHER')
  return pr.shapes.includes(s)
}

function recordMatchesSchedule(pr, schedule) {
  if (!schedule || schedule === 'any') return true
  const s = String(schedule).toUpperCase()
  // Prefer the independently verified federal schedule; fall back to the labeler-reported
  // value only when no verified match exists, and surface that distinction in the UI detail.
  if (s === 'SCHEDULED') return !!pr.scheduleValue
  if (s === 'NONE') return !pr.scheduleValue
  return pr.scheduleValue === s
}

function tokenPrefixMatch(qtok, ptok) {
  return qtok === ptok || (qtok.length >= 2 && ptok.startsWith(qtok)) || (qtok.length >= 3 && ptok.includes(qtok))
}

function sidePartialMatch(side, pr) {
  // Exact side token/compact match or partial token/compact match against the
  // record's imprint tokens in either order.
  if (!side.compact) return false
  if (pr.sequences.has(side.compact)) return true
  if (side.tokens.length === 0) return false
  return side.tokens.every((qt) => pr.imprintTokens.some((pt) => tokenPrefixMatch(qt, pt)))
}

function sideExactMatch(side, pr) {
  if (!side.compact) return false
  if (side.compact === pr.fullCompact || pr.partCompacts.has(side.compact)) return true
  if (side.tokens.length && tokenMultisetKey(side.tokens) === pr.tokenKey) return true
  return false
}

function sideAmbiguityMatch(side, pr) {
  if (!side.folded) return false
  if (pr.foldedFull && (pr.foldedFull.includes(side.folded) || side.folded === pr.foldedFull)) return true
  return false
}

function evaluateImprint(pr, sides) {
  if (!sides.length) return null
  const nonEmpty = sides.filter((s) => s.compact)
  if (!nonEmpty.length) return null
  if (nonEmpty.length === 1) {
    if (sideExactMatch(nonEmpty[0], pr)) return { matchType: 'exact', score: 1000 }
  } else {
    const combinedCompact = nonEmpty.map((s) => s.compact).join('')
    if (pr.fullCompact === combinedCompact) return { matchType: 'exact', score: 1000 }
    const combinedTokens = nonEmpty.flatMap((s) => s.tokens)
    if (combinedTokens.length && tokenMultisetKey(combinedTokens) === pr.tokenKey) return { matchType: 'exact', score: 1000 }
  }
  if (nonEmpty.every((s) => sidePartialMatch(s, pr))) {
    const qlen = nonEmpty.reduce((n, s) => n + s.compact.length, 0)
    return { matchType: 'approximate', approxReason: 'partial imprint match', score: 320 + Math.min(120, qlen * 4) }
  }
  if (nonEmpty.every((s) => sideAmbiguityMatch(s, pr))) {
    return { matchType: 'approximate', approxReason: 'transcription ambiguity (O/0, I/1, B/8, S/5)', score: 260 }
  }
  // If one side matches exactly and the other partially/ambiguously, classify
  // as approximate rather than exact.
  const allLoose = nonEmpty.every((s) => sideExactMatch(s, pr) || sidePartialMatch(s, pr) || sideAmbiguityMatch(s, pr))
  if (allLoose) {
    const ambiguous = nonEmpty.some((s) => sideAmbiguityMatch(s, pr) && !sidePartialMatch(s, pr))
    return { matchType: 'approximate', approxReason: ambiguous ? 'transcription ambiguity (O/0, I/1, B/8, S/5)' : 'partial imprint match', score: 280 }
  }
  return null
}

function matchesName(pr, nameQuery) {
  const q = normalizeText(nameQuery)
  if (!q) return true
  const qtokens = q.split(' ').filter(Boolean)
  if (!qtokens.length) return true
  return qtokens.every((qt) => pr.nameTokens.some((nt) => tokenPrefixMatch(qt, nt)))
}

export function createPillSearch(records) {
  const prepared = records.map(prepareRecord)
  const colorCounts = {}
  const shapeCounts = {}
  for (const pr of prepared) {
    for (const c of pr.colors) colorCounts[c] = (colorCounts[c] ?? 0) + 1
    for (const s of pr.shapes) shapeCounts[s] = (shapeCounts[s] ?? 0) + 1
  }
  function search(params = {}) {
    const sides = [params.imprint1, params.imprint2].map((v) => normalizeImprint(v)).filter((s) => s.compact)
    const hasImprint = sides.length > 0
    const nameQuery = String(params.name ?? '').trim()
    const hasName = nameQuery.length > 0
    const color = params.color ? String(params.color).toUpperCase() : ''
    const shape = params.shape ? String(params.shape).toUpperCase() : ''
    const sizeMin = params.sizeMin !== '' && params.sizeMin != null && Number.isFinite(Number(params.sizeMin)) ? Number(params.sizeMin) : null
    const sizeMax = params.sizeMax !== '' && params.sizeMax != null && Number.isFinite(Number(params.sizeMax)) ? Number(params.sizeMax) : null
    const scoring = String(params.scoring ?? '').trim()
    const manufacturer = normalizeText(params.manufacturer ?? '')
    const schedule = String(params.schedule ?? 'any').toLowerCase()
    const status = String(params.status ?? 'all').toLowerCase()
    const hasFilters = !!(color || shape || sizeMin != null || sizeMax != null || scoring || manufacturer || (schedule && schedule !== 'any') || (status && status !== 'all'))
    const hasAnyCriteria = hasImprint || hasName || hasFilters
    const pageSize = Math.max(1, Math.min(50, Number(params.pageSize) || 12))
    const page = Math.max(1, Number(params.page) || 1)
    if (!hasAnyCriteria) {
      return { total: 0, page, pageSize, results: [], exactCount: 0, approximateCount: 0, nameFilterCount: 0, hasMore: false, criteria: { hasImprint, hasName, hasFilters } }
    }
    const matched = []
    for (const pr of prepared) {
      if (!recordMatchesColor(pr, color)) continue
      if (!recordMatchesShape(pr, shape)) continue
      if (sizeMin != null && (pr.sizeMm == null || pr.sizeMm < sizeMin)) continue
      if (sizeMax != null && (pr.sizeMm == null || pr.sizeMm > sizeMax)) continue
      if (scoring === 'scored' && !(pr.scoreValue != null && pr.scoreValue > 1)) continue
      if (scoring === 'unscored' && !(pr.scoreValue != null && pr.scoreValue <= 1)) continue
      if (scoring && !['scored', 'unscored'].includes(scoring)) {
        const n = Number(scoring)
        if (Number.isFinite(n) && pr.scoreValue !== n) continue
      }
      if (manufacturer && !pr.labelerNorm.includes(manufacturer)) continue
      if (!recordMatchesSchedule(pr, schedule)) continue
      if (status === 'current' && pr.status !== 'current') continue
      if (status === 'historical' && pr.status !== 'historical') continue
      if (!matchesName(pr, nameQuery)) continue
      let matchType = 'filter'
      let approxReason = null
      let score = 100
      if (hasImprint) {
        const result = evaluateImprint(pr, sides)
        if (!result) continue
        matchType = result.matchType
        approxReason = result.approxReason ?? null
        score = result.score
      } else if (hasName) {
        matchType = 'name'
        score = 500
      } else {
        matchType = 'filter'
        score = 200
      }
      // Physical filters and completeness refine ranking; exact matches always
      // remain ahead of approximate matches.
      let refine = 0
      if (color) refine += 30
      if (shape) refine += 30
      if (sizeMin != null || sizeMax != null) refine += 20
      if (scoring) refine += 20
      if (manufacturer) refine += 15
      if (schedule && schedule !== 'any') refine += 15
      if (hasName && hasImprint) {
        // Name is a secondary confirmation when both imprint and name are given.
        refine += 20
      }
      let completeness = 0
      if (pr.record.imprint) completeness += 5
      if (pr.colors.length) completeness += 3
      if (pr.shapes.length) completeness += 3
      if (pr.sizeMm != null) completeness += 2
      if (pr.record.strength) completeness += 2
      if (matchType === 'name') {
        const brandExact = pr.brandText === normalizeText(nameQuery)
        const genericExact = pr.genericText === normalizeText(nameQuery)
        if (brandExact) score += 180
        else if (genericExact) score += 160
        else if (pr.brandText.startsWith(normalizeText(nameQuery))) score += 120
        else if (pr.genericText.startsWith(normalizeText(nameQuery))) score += 100
      }
      matched.push({
        record: pr.record,
        matchType,
        approxReason,
        score: score + refine + completeness,
        status: pr.status,
      })
    }
    matched.sort((a, b) =>
      b.score - a.score ||
      (a.record.status === 'current' ? 0 : 1) - (b.record.status === 'current' ? 0 : 1) ||
      String(a.record.brandName ?? '').localeCompare(String(b.record.brandName ?? '')) ||
      String(a.record.genericName ?? '').localeCompare(String(b.record.genericName ?? '')) ||
      String(a.record.productNdc ?? '').localeCompare(String(b.record.productNdc ?? ''))
    )
    const exactCount = matched.filter((x) => x.matchType === 'exact').length
    const approximateCount = matched.filter((x) => x.matchType === 'approximate').length
    const nameFilterCount = matched.length - exactCount - approximateCount
    const start = (page - 1) * pageSize
    return {
      total: matched.length,
      page,
      pageSize,
      results: matched.slice(start, start + pageSize),
      exactCount,
      approximateCount,
      nameFilterCount,
      hasMore: start + pageSize < matched.length,
      criteria: { hasImprint, hasName, hasFilters },
    }
  }
  return { search, prepared, stats: { records: prepared.length, colors: colorCounts, shapes: shapeCounts } }
}
