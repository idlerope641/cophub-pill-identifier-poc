import { createPillSearch } from './search.mjs'
import { decodeIndex } from './codec.mjs'

const $ = (id) => document.getElementById(id)
const INDEX_URL = new URL('./data/search-index.json', import.meta.url).href
const META_URL = new URL('./data/meta.json', import.meta.url).href
const CACHE_NAME = 'cophub-pill-offline-v1'
const OFFLINE_FLAG = 'cophub.pill.offline.v1'
const THEME_KEY = 'cophub.pill.theme'
const META_CACHE_KEY = 'cophub.pill.meta.v1'

const state = {
  meta: null,
  records: null,
  engine: null,
  loadingPromise: null,
  results: null,
  params: null,
  pageSize: 8,
  selected: null,
  selectedColor: null,
  selectedShape: null,
  offlineEnabled: false,
}

const views = ['search', 'results', 'detail']

function setTheme(theme) {
  const t = theme === 'dark' ? 'dark' : 'light'
  document.documentElement.dataset.theme = t
  const toggle = $('theme-toggle')
  if (toggle) {
    toggle.setAttribute('aria-label', t === 'dark' ? 'Switch to light mode' : 'Switch to dark mode')
    toggle.setAttribute('title', t === 'dark' ? 'Switch to light mode' : 'Switch to dark mode')
  }
  try { localStorage.setItem(THEME_KEY, t) } catch {}
}

function initTheme() {
  let saved = null
  try { saved = localStorage.getItem(THEME_KEY) } catch {}
  if (saved === 'light' || saved === 'dark') { setTheme(saved); return }
  const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
  setTheme(prefersDark ? 'dark' : 'light')
}

function showView(name) {
  for (const v of views) {
    const node = $(`view-${v}`)
    if (node) node.hidden = v !== name
  }
  window.scrollTo({ top: 0, behavior: 'instant' })
}

function formatBytes(bytes) {
  const n = Number(bytes) || 0
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(2)} MB`
}

function formatDate(iso) {
  if (!iso) return 'Not available'
  const s = String(iso)
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10)
  const d = new Date(s)
  return Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 10) : s
}

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue
    if (k === 'class') node.className = v
    else if (k === 'text') node.textContent = v
    else if (k === 'html') node.innerHTML = v
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v)
    else if (v === true) node.setAttribute(k, '')
    else node.setAttribute(k, String(v))
  }
  for (const c of Array.isArray(children) ? children : [children]) {
    if (c == null) continue
    if (typeof c === 'string' || typeof c === 'number') node.append(document.createTextNode(String(c)))
    else node.append(c)
  }
  return node
}

function svgIcon(paths, cls = 'icon') {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('class', cls)
  for (const d of paths) {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    p.setAttribute('d', d)
    svg.append(p)
  }
  return svg
}

function photoPlaceholder(record, large = false) {
  const box = el('div', { class: 'photo-placeholder', 'aria-label': 'Reference photograph not redistributed in this proof of concept' }, [
    svgIcon(['M4 5h16v14H4z', 'm5 16 4-4 3 3 2-2 5 5', 'M8.5 9.5h.01']),
    el('span', { text: record.hasLabelMedia ? 'Reference photo' : 'Photo not available' }),
  ])
  if (large && record.hasLabelMedia) box.append(el('span', { text: 'Official media link available' }))
  return box
}

function setFormMessage(text, isError = false) {
  const node = $('form-message')
  if (!node) return
  node.textContent = text || ''
  node.classList.toggle('error', !!isError)
}

function setChip(attr, value) {
  const key = attr === 'color' ? 'selectedColor' : 'selectedShape'
  state[key] = state[key] === value ? null : value
  const selector = attr === 'color' ? '#color-chips .color-chip' : '#shape-chips .shape-chip'
  document.querySelectorAll(selector).forEach((btn) => {
    const val = btn.dataset[attr]
    btn.setAttribute('aria-pressed', String(val === state[key]))
  })
}

function initChips() {
  document.querySelectorAll('#color-chips .color-chip').forEach((btn) => {
    btn.addEventListener('click', () => setChip('color', btn.dataset.color))
  })
  document.querySelectorAll('#shape-chips .shape-chip').forEach((btn) => {
    btn.addEventListener('click', () => setChip('shape', btn.dataset.shape))
  })
}

function buildParams() {
  const val = (id) => ($(id)?.value ?? '').trim()
  const sizeMin = val('size-min')
  const sizeMax = val('size-max')
  if (sizeMin !== '' && sizeMax !== '' && Number(sizeMin) > Number(sizeMax)) {
    throw new Error('Size minimum cannot be greater than size maximum.')
  }
  return {
    imprint1: val('imprint1'),
    imprint2: val('imprint2'),
    name: val('name-query'),
    color: state.selectedColor ?? '',
    shape: state.selectedShape ?? '',
    sizeMin,
    sizeMax,
    scoring: val('scoring'),
    manufacturer: val('manufacturer'),
    schedule: val('schedule') || 'any',
    status: val('record-status') || 'all',
    pageSize: state.pageSize,
  }
}

function hasCriteria(params) {
  return !!(params.imprint1 || params.imprint2 || params.name || params.color || params.shape ||
    params.sizeMin !== '' || params.sizeMax !== '' || params.scoring || params.manufacturer ||
    (params.schedule && params.schedule !== 'any') || (params.status && params.status !== 'all'))
}

async function offlineCacheHasIndex() {
  if (!('caches' in window)) return false
  try {
    const cache = await caches.open(CACHE_NAME)
    return !!(await cache.match(INDEX_URL))
  } catch { return false }
}

async function loadIndex() {
  if (state.engine) return state.engine
  if (state.loadingPromise) return state.loadingPromise
  state.loadingPromise = (async () => {
    let data = null
    let fromCache = false
    const online = navigator.onLine !== false
    if (online) {
      try {
        const res = await fetch(INDEX_URL, { cache: 'no-store' })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const clone = res.clone()
        data = await res.json()
        if (state.offlineEnabled && 'caches' in window) {
          try {
            const cache = await caches.open(CACHE_NAME)
            await cache.put(INDEX_URL, clone)
          } catch {}
        }
      } catch (err) {
        data = null
      }
    }
    if (!data && 'caches' in window) {
      try {
        const cache = await caches.open(CACHE_NAME)
        const hit = await cache.match(INDEX_URL)
        if (hit) { data = await hit.json(); fromCache = true }
      } catch {}
    }
    let records = null
    try {
      if (data) records = decodeIndex(data)
    } catch { records = null }
    if (!Array.isArray(records) || records.length === 0) {
      throw new Error('Unable to load the pill reference dataset. Check your connection, or download the optional offline text index while online.')
    }
    state.records = records
    state.engine = createPillSearch(records)
    state.loadedFromOfflineCache = fromCache
    return state.engine
  })()
  try {
    return await state.loadingPromise
  } finally {
    state.loadingPromise = null
  }
}

async function runSearch(params, page = 1, { updateView = true } = {}) {
  const btn = $('find-btn')
  const oldLabel = btn ? btn.innerHTML : ''
  try {
    if (btn) { btn.disabled = true; btn.textContent = 'Searching…' }
    setFormMessage('')
    const engine = await loadIndex()
    const out = engine.search({ ...params, page, pageSize: state.pageSize })
    state.params = { ...params }
    state.results = out
    state.page = page
    renderResults(out, params)
    if (updateView) showView('results')
    if (state.loadedFromOfflineCache) {
      setResultsNotice('Loaded from the downloaded offline text index. Data may be older than the current official sources.')
    } else if (out.total > 0) {
      renderDefaultNotice(out, params)
    }
  } catch (err) {
    setFormMessage(String(err?.message ?? err), true)
    if (updateView) showView('search')
    showToast(String(err?.message ?? err))
  } finally {
    if (btn) { btn.disabled = false; btn.innerHTML = oldLabel }
  }
}

function renderDefaultNotice(out, params) {
  const notice = $('results-notice')
  if (!notice) return
  if (out.criteria.hasImprint) {
    notice.hidden = false
    notice.textContent = out.exactCount > 0
      ? 'Exact imprint matches are listed first. Approximate matches are clearly flagged and are not confirmed identifications. Verify all physical characteristics and official labeling.'
      : 'No exact imprint match was found. These are approximate or characteristic-based reference matches only — not confirmed identifications.'
  } else if (out.criteria.hasName) {
    notice.hidden = false
    notice.textContent = 'Medication name/filter matches only. No imprint was entered, so these are not exact imprint matches. Verify the imprint, physical characteristics and official labeling.'
  } else {
    notice.hidden = false
    notice.textContent = 'Characteristic filter matches only. No imprint was entered, so these are not exact imprint matches. Verify the medication and physical characteristics.'
  }
}

function setResultsNotice(text) {
  const notice = $('results-notice')
  if (!notice) return
  notice.hidden = false
  notice.textContent = text
}

function resultSubtitle(r) {
  const parts = []
  if (r.genericName && r.brandName && r.genericName.toLowerCase() !== r.brandName.toLowerCase()) parts.push(r.genericName)
  if (r.strength) parts.push(r.strength)
  if (r.labelerName) parts.push(r.labelerName)
  return parts.join(' · ')
}

function physicalSummary(r) {
  const parts = []
  if (r.colors?.length) parts.push(r.colors.join(' / ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()))
  if (r.shapes?.length) parts.push(r.shapes.join(' / ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()))
  if (r.sizeMm != null) parts.push(`${r.sizeMm} mm`)
  if (r.scoring) parts.push(r.scoring)
  return parts.length ? parts.join(' · ') : 'Physical details not listed'
}


function federalSummary(r) {
  if (r.federalSchedule) return r.federalSchedule + ' — verified against 21 CFR 1308'
  if (r.deaSchedule) return 'Labeler-reported ' + r.deaSchedule + ' only — not independently matched'
  return 'Not listed in verified source or labeler data'
}
function kansasSummary(r) {
  if (r.kansasSchedule) return r.kansasSchedule + ' — verified against Kansas statute'
  return 'Not matched in official Kansas source'
}
function agreementText(r) {
  switch (r.federalLabelerAgreement) {
    case 'agree': return 'Agree (independent federal match equals labeler-reported FDA NDC schedule)'
    case 'conflict': return 'Discrepancy — labeler-reported ' + (r.deaSchedule || 'none') + ' vs independent ' + (r.federalSchedule || 'none') + '; verify official sources'
    case 'labeler_reported_unmatched': return 'Labeler-reported ' + (r.deaSchedule || 'schedule') + ' but no active-ingredient match in 21 CFR Part 1308; not independently verified'
    case 'labeler_missing': return 'Independent match ' + (r.federalSchedule || 'found') + '; labeler did not report a DEA schedule'
    case 'legacy_prior_record': return 'Retained prior record — independent reclassification pending next complete snapshot'
    default: return 'Not listed as controlled in either source'
  }
}
function scheduleBadge(r) {
  if (r.federalLabelerAgreement === 'conflict') return 'Schedule discrepancy — verify'
  if (r.federalLabelerAgreement === 'labeler_reported_unmatched') return 'Labeler schedule not independently matched'
  return null
}
function updateFallback(out, params) {
  const card = $('fallback-card')
  if (!card) return
  let reason = ''
  if (out.total === 0) reason = 'No reference matches were found.'
  else if (params.imprint1 || params.imprint2) {
    if (out.exactCount === 0) reason = 'Only approximate or characteristic-based matches were found — the imprint did not exactly match.'
    else if (out.exactCount > 1) reason = out.exactCount + ' records share an exact imprint match, so the result is inconclusive without additional physical characteristics.'
  }
  card.hidden = !reason
  const node = $('fallback-reason')
  if (node && reason) node.textContent = reason + ' These external sites are not controlled by CopHub and receive no search text from this page.'
}

function createResultCard(item, upTo) {
  const r = item.record
  const badgeClass = item.matchType === 'exact' ? 'match-exact' : item.matchType === 'approximate' ? 'match-approx' : 'match-other'
  const badgeText = item.matchType === 'exact' ? 'Exact imprint match' : item.matchType === 'approximate' ? 'Approximate match — verify' : (upTo === 'name' ? 'Name match — verify' : 'Characteristic match — verify')
  const title = r.brandName || r.genericName || 'Unnamed medication'
  const cards = []
  const badgeRow = el('div', { class: 'badge-row' }, [
    el('span', { class: `match-badge ${badgeClass}`, text: badgeText }),
    el('span', { class: `match-badge ${r.status === 'historical' ? 'status-historical' : 'status-current'}`, text: r.status === 'historical' ? 'Historical / discontinued' : 'Current' }),
  ])
  if (item.matchType === 'approximate' && item.approxReason) {
    badgeRow.append(el('span', { class: 'match-badge status-historical', text: item.approxReason }))
  }
  const schedBadge = scheduleBadge(r)
  if (schedBadge) badgeRow.append(el('span', { class: 'match-badge status-historical', text: schedBadge }))
  const main = el('div', { class: 'result-main' }, [
    badgeRow,
    el('h3', { class: 'result-title', text: title }),
    el('p', { class: 'result-sub', text: resultSubtitle(r) }),
    el('p', { class: 'result-line' }, [el('b', { text: 'Imprint: ' }), r.imprint || 'Not available']),
    el('p', { class: 'result-line', text: physicalSummary(r) }),
    el('p', { class: 'result-line muted', text: `Federal schedule: ${federalSummary(r)} · Kansas: ${kansasSummary(r)}` }),
    el('p', { class: 'result-line muted', text: `NDC ${r.productNdc} · Source verified ${formatDate(r.lastVerifiedAt)} · Source published ${formatDate(r.sourcePublishedDate)}` }),
  ])
  const actions = el('div', { class: 'result-actions' }, [
    el('button', { type: 'button', class: 'details-btn', 'data-detail-id': r.id, onClick: () => openDetail(item), text: 'View details' }),
  ])
  if (r.source?.dailyMedLabelUrl) {
    actions.append(el('a', { class: 'source-link', href: r.source.dailyMedLabelUrl, target: '_blank', rel: 'noopener noreferrer', text: 'DailyMed source ↗' }))
  }
  if (r.source?.openFdaNdcUrl) {
    actions.append(el('a', { class: 'source-link', href: r.source.openFdaNdcUrl, target: '_blank', rel: 'noopener noreferrer', text: 'openFDA NDC ↗' }))
  }
  main.append(actions)
  const card = el('article', { class: 'result-card', 'data-result-id': r.id, 'data-match-type': item.matchType }, [
    photoPlaceholder(r),
    main,
  ])
  return card
}

function clearNode(node) { while (node.firstChild) node.removeChild(node.firstChild) }

function renderResults(out, params) {
  const listExact = $('exact-list')
  const listApprox = $('approx-list')
  const listOther = $('other-list')
  clearNode(listExact); clearNode(listApprox); clearNode(listOther)
  const exact = out.results.filter((x) => x.matchType === 'exact')
  const approx = out.results.filter((x) => x.matchType === 'approximate')
  const other = out.results.filter((x) => x.matchType !== 'exact' && x.matchType !== 'approximate')
  $('exact-section').hidden = exact.length === 0
  $('approx-section').hidden = approx.length === 0
  $('other-section').hidden = other.length === 0
  exact.forEach((x) => listExact.append(createResultCard(x)))
  approx.forEach((x) => listApprox.append(createResultCard(x)))
  other.forEach((x) => listOther.append(createResultCard(x, params.name ? 'name' : 'filter')))
  $('results-empty').hidden = out.total > 0
  const totalPages = Math.max(1, Math.ceil(out.total / out.pageSize))
  const summaryParts = []
  summaryParts.push(out.total === 0 ? 'No matches' : `${out.total} reference ${out.total === 1 ? 'match' : 'matches'}`)
  if (out.criteria.hasImprint) {
    summaryParts.push(`${out.exactCount} exact imprint`)
    summaryParts.push(`${out.approximateCount} approximate`)
    if (out.nameFilterCount) summaryParts.push(`${out.nameFilterCount} name/filter`)
  }
  if (out.total > 0) summaryParts.push(`page ${out.page} of ${totalPages}`)
  $('results-summary').textContent = summaryParts.join(' · ')
  const pag = $('pagination')
  pag.hidden = totalPages <= 1
  $('prev-page').disabled = out.page <= 1
  $('next-page').disabled = out.page >= totalPages
  $('page-info').textContent = `Page ${out.page} of ${totalPages}`
  if (out.total > 0) renderDefaultNotice(out, params)
  updateFallback(out, params)
}

function kv(dt, dd) {
  return [el('dt', { text: dt }), el('dd', {}, Array.isArray(dd) ? dd : [String(dd)])]
}

function openDetail(item) {
  state.selected = item
  const r = item.record
  const root = $('detail-content')
  clearNode(root)
  const badgeClass = item.matchType === 'exact' ? 'match-exact' : item.matchType === 'approximate' ? 'match-approx' : 'match-other'
  const badgeText = item.matchType === 'exact' ? 'Exact imprint match' : item.matchType === 'approximate' ? 'Approximate match — verify' : 'Name / characteristic match — verify'
  const title = r.brandName || r.genericName || 'Unnamed medication'
  const head = el('div', { class: 'detail-head' }, [
    photoPlaceholder(r, true),
    el('div', { class: 'result-main' }, [
      el('div', { class: 'badge-row' }, [
        el('span', { class: `match-badge ${badgeClass}`, text: badgeText }),
        el('span', { class: `match-badge ${r.status === 'historical' ? 'status-historical' : 'status-current'}`, text: r.status === 'historical' ? 'Historical / discontinued' : 'Current record' }),
      ]),
      el('h1', { class: 'detail-title', id: 'detail-heading', text: title }),
      el('p', { class: 'result-sub', text: resultSubtitle(r) }),
      item.matchType === 'approximate' && item.approxReason ? el('p', { class: 'result-line muted', text: `Match basis: ${item.approxReason}. Not a confirmed identification.` }) : null,
      el('p', { class: 'result-line muted', text: `NDC ${r.productNdc} · Record status: ${r.marketingStatus || (r.status === 'historical' ? 'Historical' : 'Current')}` }),
    ]),
  ])

  const identification = el('div', { class: 'detail-section' }, [
    el('h2', { text: 'Identification' }),
    el('dl', { class: 'kv-list' }, [
      ...kv('Imprint', r.imprint || 'Not available'),
      ...kv('Imprint parts', (r.imprintParts ?? []).length ? r.imprintParts.join(' · ') : 'Not available'),
      ...kv('Color', (r.colors ?? []).length ? r.colors.join(' / ') : 'Not available'),
      ...kv('Shape', (r.shapes ?? []).length ? r.shapes.join(' / ') : 'Not available'),
      ...kv('Size', r.sizeMm != null ? `${r.sizeMm} mm` : 'Not available'),
      ...kv('Scoring', r.scoring || 'Not available'),
      ...kv('Dosage form', r.dosageForm || 'Not available'),
      ...kv('Prescription status', r.prescriptionStatus || 'Not available'),
      ...kv('Federal schedule — independent (21 CFR 1308)', r.federalSchedule ? `${r.federalSchedule} — verified` : 'Not matched in 21 CFR Part 1308'),
      ...kv('Federal schedule — labeler-reported (FDA NDC)', r.deaSchedule || 'Not listed by labeler'),
      ...kv('Labeler / independent agreement', agreementText(r)),
      ...kv('Kansas classification — independent (K.S.A.)', r.kansasSchedule ? `${r.kansasSchedule} — verified` : 'Not matched in K.S.A. 65-4101 et seq.'),
    ]),
    el('p', { class: 'field-help', text: 'SPL imprint text is semicolon-delimited; the source data does not reliably indicate which portion is on each side. Federal and Kansas classifications are automated source matches, not legal advice; labeler-reported schedules are shown separately and are not treated as independently verified.' }),
  ])

  const medication = el('div', { class: 'detail-section' }, [
    el('h2', { text: 'Medication information' }),
    el('dl', { class: 'kv-list' }, [
      ...kv('Brand name', r.brandName || 'Not available'),
      ...kv('Generic name', r.genericName || 'Not available'),
      ...kv('Strength', r.strength || 'Not available'),
      ...kv('Active ingredients', (r.activeIngredients ?? []).length ? r.activeIngredients.map((x) => `${x.name}${x.strength ? ` — ${x.strength}` : ''}`).join('; ') : 'Not available'),
      ...kv('Manufacturer / labeler', r.labelerName || 'Not available'),
      ...kv('Product type', r.productType || 'Not available'),
      ...kv('Marketing category', r.marketingCategory || 'Not available'),
      ...kv('Marketing start', r.marketingStartDate || 'Not available'),
      ...kv('Marketing end', r.marketingEndDate || 'Not listed'),
      ...kv('National Drug Code', r.productNdc),
      ...kv('RxNorm identifier', r.rxcui || 'Not available'),
      ...kv('UNII identifiers', (r.unii ?? []).length ? r.unii.join(', ') : 'Not available'),
      ...kv('Package NDCs', (r.packageNdcs ?? []).length ? r.packageNdcs.join(', ') : 'Not available'),
    ]),
  ])

  const sourceLinks = el('ul', { class: 'link-list' })
  if (r.source?.openFdaNdcUrl) sourceLinks.append(el('li', {}, el('a', { href: r.source.openFdaNdcUrl, target: '_blank', rel: 'noopener noreferrer', text: 'openFDA NDC record (official API source) ↗' })))
  if (r.source?.dailyMedLabelUrl) sourceLinks.append(el('li', {}, el('a', { href: r.source.dailyMedLabelUrl, target: '_blank', rel: 'noopener noreferrer', text: 'DailyMed official label page ↗' })))
  if (r.source?.dailyMedMediaApiUrl) sourceLinks.append(el('li', {}, el('a', { href: r.source.dailyMedMediaApiUrl, target: '_blank', rel: 'noopener noreferrer', text: 'DailyMed official media metadata (photographs, if any) ↗' })))
  if (r.source?.rxNormUrl) sourceLinks.append(el('li', {}, el('a', { href: r.source.rxNormUrl, target: '_blank', rel: 'noopener noreferrer', text: 'RxNav / RxNorm concept ↗' })))
  if (r.source?.deaScheduleUrl || r.source?.federalScheduleUrl) sourceLinks.append(el('li', {}, el('a', { href: r.source.federalScheduleUrl || r.source.deaScheduleUrl, target: '_blank', rel: 'noopener noreferrer', text: '21 CFR Part 1308 — federal controlled substance schedules (eCFR) ↗' })))
  if (r.source?.kansasScheduleUrl) sourceLinks.append(el('li', {}, el('a', { href: r.source.kansasScheduleUrl, target: '_blank', rel: 'noopener noreferrer', text: 'Kansas Revisor — K.S.A. Chapter 65 ↗' })))

  const sourceSection = el('div', { class: 'detail-section' }, [
    el('h2', { text: 'Source, verification and photographs' }),
    el('dl', { class: 'kv-list' }, [
      ...kv('Federal match basis', r.federalScheduleBasis || 'No active-ingredient match in 21 CFR Part 1308'),
      ...kv('Kansas match basis', r.kansasScheduleBasis || 'No active-ingredient match in K.S.A. sources'),
      ...kv('Last verified', formatDate(r.lastVerifiedAt)),
      ...kv('Source published', formatDate(r.sourcePublishedDate)),
      ...kv('First seen', formatDate(r.firstSeenAt)),
      ...kv('Photograph status', r.photoStatus === 'not_redistributed' ? 'Not redistributed in this POC; placeholder shown' : r.photoStatus),
      ...kv('Photo note', r.photoNote || 'Reference photography is not redistributed in this POC.'),
      ...kv('Historical reason', r.historicalReason ? String(r.historicalReason).replace(/_/g, ' ') : 'Not applicable'),
      ...kv('Data flags', (r.flags ?? []).length ? r.flags.map((f) => f.replace(/_/g, ' ')).join(' · ') : 'None'),
    ]),
    sourceLinks,
  ])

  const conflicts = []
  if ((r.conflicts ?? []).length) {
    const box = el('div', { class: 'conflict-box' }, [
      el('strong', { text: `${r.conflicts.length} unresolved source ${r.conflicts.length === 1 ? 'discrepancy' : 'discrepancies'} retained` }),
      el('ul', {}, r.conflicts.map((c) => el('li', { text: `${c.field}: openFDA=${c.openFda ?? JSON.stringify(c.previous ?? '')} | DailyMed=${c.dailyMed ?? JSON.stringify(c.current ?? '')} — ${c.note}` }))),
    ])
    conflicts.push(box)
  }
  if ((r.sourceVariances ?? []).length) {
    const box = el('div', { class: 'conflict-box variance-box' }, [
      el('strong', { text: `${r.sourceVariances.length} source ${r.sourceVariances.length === 1 ? 'variance' : 'variances'} resolved with explicit evidence rules (both values retained)` }),
      el('ul', {}, r.sourceVariances.map((v) => el('li', { text: `${v.field}: openFDA=${v.openFda ?? '—'} | DailyMed=${v.dailyMed ?? '—'} — ${v.note || v.resolution}` }))),
    ])
    conflicts.push(box)
  }

  const safeguards = el('div', { class: 'detail-section' }, [
    el('h2', { text: 'Law enforcement safeguards' }),
    el('div', { class: 'disclaimer-box' }, [
      el('strong', { text: 'Reference only — not a forensic identification. ' }),
      el('ul', { class: 'warning-list', style: 'margin-top:6px' }, [
        el('li', { text: 'Visual characteristics cannot confirm chemical composition.' }),
        el('li', { text: 'Counterfeit medications may imitate legitimate pharmaceutical products.' }),
        el('li', { text: 'Controlled substance classifications do not independently establish unlawful possession.' }),
        el('li', { text: 'Results do not independently establish reasonable suspicion or probable cause.' }),
        el('li', { text: 'Laboratory analysis may be necessary to confirm substance identity.' }),
      ]),
    ]),
  ])

  const copyBtn = el('button', { type: 'button', class: 'copy-btn', id: 'copy-details-btn', text: 'Copy reference details' })
  copyBtn.addEventListener('click', () => copyReferenceDetails(item))
  const copyArea = el('div', { class: 'copy-area' }, [
    copyBtn,
    el('button', { type: 'button', class: 'copy-btn', id: 'back-to-results-btn', text: 'Back to potential matches' }),
  ])
  copyArea.lastChild.addEventListener('click', () => { if (state.results) showView('results'); else showView('search') })

  const card = el('div', { class: 'detail-card' }, [head, identification, medication, ...conflicts, sourceSection, safeguards])
  root.append(card, copyArea)
  showView('detail')
}

function copyReferenceDetails(item) {
  const r = item.record
  const matchLabel = item.matchType === 'exact' ? 'Exact imprint match' : item.matchType === 'approximate' ? `Approximate match — verify (${item.approxReason || 'not exact'})` : 'Name/characteristic match — verify'
  const lines = [
    'CopHub Pill Identifier — POTENTIAL REFERENCE MATCH, NOT A CONFIRMED CHEMICAL IDENTIFICATION',
    'Visual characteristics cannot confirm chemical composition. Counterfeit medications may imitate legitimate products. Laboratory analysis may be necessary.',
    '',
    `Match designation: ${matchLabel}`,
    `Record status: ${r.marketingStatus || (r.status === 'historical' ? 'Historical / discontinued' : 'Current')}`,
    `Medication: ${r.brandName || r.genericName || 'Unnamed medication'}${r.genericName && r.genericName !== r.brandName ? ` (${r.genericName})` : ''}`,
    `Strength: ${r.strength || 'Not available'}`,
    `Manufacturer/labeler: ${r.labelerName || 'Not available'}`,
    `Imprint: ${r.imprint || 'Not available'}`,
    `Color: ${(r.colors ?? []).join(' / ') || 'Not available'}`,
    `Shape: ${(r.shapes ?? []).join(' / ') || 'Not available'}`,
    `Size: ${r.sizeMm != null ? `${r.sizeMm} mm` : 'Not available'}`,
    `Scoring: ${r.scoring || 'Not available'}`,
    `Dosage form: ${r.dosageForm || 'Not available'}`,
    `Federal schedule (labeler-reported FDA NDC): ${r.deaSchedule || 'Not listed by labeler'}`,
    `Federal schedule (independent 21 CFR 1308 match): ${r.federalSchedule || 'Not matched'}`,
    `Labeler/independent agreement: ${agreementText(r)}`,
    `Kansas classification (independent K.S.A. match): ${r.kansasSchedule || 'Not matched'}`,
    `NDC: ${r.productNdc}`,
    `RxNorm: ${r.rxcui || 'Not available'}`,
    `Last verified: ${formatDate(r.lastVerifiedAt)}`,
    `Primary source: ${r.source?.dailyMedLabelUrl || r.source?.openFdaNdcUrl || 'Official source link unavailable'}`,
    '',
    'POTENTIAL REFERENCE MATCH ONLY. Results do not establish probable cause or unlawful possession. Verify current official labeling and applicable law before enforcement.',
  ]
  const text = lines.join('\n')
  const done = () => {
    showToast('Reference details copied — potential reference match only, not a confirmed identification.')
    const btn = $('copy-details-btn')
    if (btn) { btn.textContent = 'Copied — potential reference only'; setTimeout(() => { const b = $('copy-details-btn'); if (b) b.textContent = 'Copy reference details' }, 2200) }
  }
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done))
  } else fallbackCopy(text, done)
}

function fallbackCopy(text, done) {
  const ta = document.createElement('textarea')
  ta.value = text
  ta.setAttribute('readonly', '')
  ta.style.position = 'fixed'
  ta.style.left = '-9999px'
  document.body.append(ta)
  ta.select()
  try { document.execCommand('copy'); done() } catch { showToast('Copy failed. Select the reference text and copy manually.') }
  ta.remove()
}

let toastTimer = null
function showToast(text) {
  const node = $('toast')
  if (!node) return
  node.textContent = text
  node.hidden = false
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { node.hidden = true }, 3600)
}

function resetForm() {
  $('pill-form').reset()
  state.selectedColor = null
  state.selectedShape = null
  document.querySelectorAll('#color-chips .color-chip, #shape-chips .shape-chip').forEach((btn) => btn.setAttribute('aria-pressed', 'false'))
  setFormMessage('')
}

async function updateOfflineUi() {
  const meta = state.meta
  const sizeBytes = meta?.sizes?.searchIndexBytes
  const gzipBytes = meta?.sizes?.searchIndexGzipBytes
  const label = $('offline-size-label')
  const btn = $('offline-download-btn')
  const remove = $('offline-remove-btn')
  const status = $('offline-status')
  if (label) {
    label.textContent = sizeBytes != null
      ? `Offline text index: ${formatBytes(sizeBytes)} (${Number(sizeBytes).toLocaleString()} bytes exact)`
      : 'Offline text index: size unavailable'
  }
  const hasCache = await offlineCacheHasIndex()
  state.offlineEnabled = hasCache || (() => { try { return localStorage.getItem(OFFLINE_FLAG) === '1' } catch { return false } })()
  if (btn) {
    btn.disabled = sizeBytes == null
    btn.textContent = hasCache ? 'Refresh offline index' : (sizeBytes != null ? `Download offline index (${formatBytes(sizeBytes)})` : 'Download offline index')
    btn.hidden = false
  }
  if (remove) remove.hidden = !hasCache
  if (status) {
    status.textContent = hasCache
      ? `Offline text index is saved on this device (${formatBytes(sizeBytes)}). You can remove it at any time. Photographs are never cached.`
      : 'Optional. Downloads only the text index so identification still works without a connection. Exact size is shown before installation; photographs are never cached.'
  }
}

async function downloadOfflineIndex() {
  const btn = $('offline-download-btn')
  const meta = state.meta
  const size = meta?.sizes?.searchIndexBytes
  if (btn) btn.disabled = true
  try {
    if (!('caches' in window)) throw new Error('This browser does not support Cache Storage.')
    const res = await fetch(INDEX_URL, { cache: 'no-store' })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const cache = await caches.open(CACHE_NAME)
    await cache.put(INDEX_URL, res.clone())
    try { localStorage.setItem(OFFLINE_FLAG, '1') } catch {}
    state.offlineEnabled = true
    await updateOfflineUi()
    showToast(`Offline text index saved (${formatBytes(size)} exact). Photographs are not cached.`)
  } catch (err) {
    if (btn) btn.disabled = false
    showToast(`Offline download failed: ${String(err?.message ?? err)}`)
  }
}

async function removeOfflineIndex() {
  try {
    if ('caches' in window) {
      const cache = await caches.open(CACHE_NAME)
      await cache.delete(INDEX_URL)
    }
    try { localStorage.removeItem(OFFLINE_FLAG) } catch {}
    state.offlineEnabled = false
    // Do not keep an offline copy in memory after removal; next search reloads online.
    state.records = null
    state.engine = null
    await updateOfflineUi()
    showToast('Offline pharmaceutical data removed from this device.')
  } catch (err) {
    showToast(`Could not remove offline data: ${String(err?.message ?? err)}`)
  }
}

async function loadMeta() {
  let meta = null
  try {
    if (navigator.onLine !== false) {
      const res = await fetch(META_URL, { cache: 'no-store' })
      if (res.ok) {
        meta = await res.json()
        try { localStorage.setItem(META_CACHE_KEY, JSON.stringify(meta)) } catch {}
      }
    }
  } catch {}
  if (!meta) {
    try { meta = JSON.parse(localStorage.getItem(META_CACHE_KEY) || 'null') } catch {}
  }
  state.meta = meta
  const freshness = $('data-freshness')
  const dialogMeta = $('dialog-meta')
  if (meta) {
    const c = meta.counts || {}
    const scope = meta.mode === 'full-corpus-incremental'
      ? `Eligible openFDA NDC oral solid-dose population (${meta.population?.exportDate ?? 'snapshot date unavailable'}) + historical · ${c.uniquePhysicalAppearances ?? '?'} unique physical appearances` + (meta.cloud?.fetchComplete === false ? ` · incremental fetch in progress (${meta.cloud.pendingLabelSetIds} labels pending)` : '')
      : 'Representative POC sample from FDA openFDA NDC and NLM DailyMed'
    const text = `Dataset updated ${formatDate(meta.syncDate)} · ${c.totalRecords ?? '?'} records (${c.currentRecords ?? '?'} current, ${c.historicalRecords ?? '?'} historical) · ${c.uniqueImprints ?? '?'} unique imprints · ${scope}`
    if (freshness) freshness.textContent = text
    if (dialogMeta) {
      dialogMeta.textContent = `POC dataset generated ${formatDate(meta.generatedAt)}. Search index: ${formatBytes(meta.sizes?.searchIndexBytes)} (${formatBytes(meta.sizes?.searchIndexGzipBytes)} gzip). Estimated added monthly operating cost: $0. Records: ${c.totalRecords}; searchable physical/imprint records: ${c.searchablePillRecords}; unique imprints: ${c.uniqueImprints}; unique physical appearances: ${c.uniquePhysicalAppearances ?? 'n/a'}; unresolved conflicts: ${c.recordsWithConflicts}; resolved variances: ${c.resolvedSourceVariances ?? 0}; federal classifications verified: ${meta.coverage?.federalScheduleVerified?.count ?? 0}; Kansas classifications verified: ${meta.coverage?.kansasScheduleVerified?.count ?? 0}.`
    }
  } else if (freshness) {
    freshness.textContent = 'Dataset metadata unavailable offline. Search may still work if the offline index was downloaded.'
  }
  await updateOfflineUi()
}

function initEvents() {
  $('theme-toggle').addEventListener('click', () => {
    setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark')
  })
  const dialog = $('info-dialog')
  const openInfo = () => { if (!dialog.open) dialog.showModal() }
  $('info-btn').addEventListener('click', openInfo)
  $('detail-info-btn').addEventListener('click', openInfo)
  $('info-close').addEventListener('click', () => dialog.close())
  dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close() })

  $('pill-form').addEventListener('submit', (e) => {
    e.preventDefault()
    try {
      const params = buildParams()
      if (!hasCriteria(params)) {
        setFormMessage('Enter an imprint or choose at least one characteristic, name or filter.', true)
        return
      }
      runSearch(params, 1, { updateView: true })
    } catch (err) {
      setFormMessage(String(err?.message ?? err), true)
    }
  })
  $('clear-btn').addEventListener('click', () => {
    resetForm()
    setFormMessage('Filters cleared.')
  })
  $('results-back-btn').addEventListener('click', () => showView('search'))
  $('detail-back-btn').addEventListener('click', () => { if (state.results) showView('results'); else showView('search') })
  $('prev-page').addEventListener('click', () => {
    if (state.params && state.results && state.results.page > 1) runSearch(state.params, state.results.page - 1, { updateView: false })
  })
  $('next-page').addEventListener('click', () => {
    if (state.params && state.results && state.results.hasMore) runSearch(state.params, state.results.page + 1, { updateView: false })
  })
  $('offline-download-btn').addEventListener('click', downloadOfflineIndex)
  $('offline-remove-btn').addEventListener('click', removeOfflineIndex)
}

async function init() {
  initTheme()
  initChips()
  initEvents()
  await loadMeta()
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {})
}

init()
