import { XMLParser } from 'fast-xml-parser'

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  parseTagValue: false,
  trimValues: true,
  removeNSPrefix: true,
  ignoreDeclaration: true,
  ignorePiTags: true,
})

const asArray = (v) => (v == null ? [] : Array.isArray(v) ? v : [v])
const textOf = (v) => {
  if (v == null) return ''
  if (typeof v === 'string' || typeof v === 'number') return String(v).trim()
  if (Array.isArray(v)) return v.map(textOf).filter(Boolean).join(' ').trim()
  if (typeof v === 'object') return textOf(v['#text'] ?? v['@_value'] ?? v['@_displayName'] ?? v['@_code'] ?? '')
  return ''
}
const codeOf = (node) => {
  for (const c of asArray(node?.code)) {
    if (typeof c === 'object') return String(c['@_code'] ?? '')
  }
  return ''
}
const displayOf = (value) => {
  if (value == null) return ''
  if (typeof value === 'string' || typeof value === 'number') return String(value).trim()
  if (Array.isArray(value)) return value.map(displayOf).find(Boolean) ?? ''
  return String(value['@_displayName'] ?? value['#text'] ?? value['@_value'] ?? '').trim()
}
const normalizeName = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
const effectiveDate = (v) => {
  const s = String(v ?? '').replace(/[^0-9]/g, '')
  if (s.length < 8) return null
  return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`
}

function collectMediaRefs(node, out = new Set()) {
  if (!node || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    for (const v of node) collectMediaRefs(v, out)
    return out
  }
  if (node.observationMedia) {
    for (const media of asArray(node.observationMedia)) {
      for (const value of asArray(media?.value)) {
        const refs = asArray(value?.reference)
        for (const ref of refs) {
          const name = typeof ref === 'object' ? ref['@_value'] : ref
          if (name) out.add(String(name).trim())
        }
      }
    }
  }
  for (const v of Object.values(node)) collectMediaRefs(v, out)
  return out
}

function collectProductItems(node, out = []) {
  if (!node || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    for (const v of node) collectProductItems(v, out)
    return out
  }
  if (node.manufacturedProduct && node.subjectOf) out.push(node)
  for (const v of Object.values(node)) collectProductItems(v, out)
  return out
}

function parseCharacteristics(subjectOf) {
  const chars = {}
  for (const so of asArray(subjectOf)) {
    for (const ch of asArray(so?.characteristic)) {
      const code = codeOf(ch)
      if (!code || !code.startsWith('SPL')) continue
      for (const value of asArray(ch?.value)) {
        if (!chars[code]) chars[code] = []
        chars[code].push({
          text: textOf(value),
          displayName: displayOf(value),
          value: typeof value === 'object' ? value['@_value'] ?? null : null,
          unit: typeof value === 'object' ? value['@_unit'] ?? null : null,
        })
      }
    }
  }
  const colors = []
  for (const c of chars.SPLCOLOR ?? []) {
    const v = (c.displayName || c.text || '').trim().toUpperCase()
    if (v && !colors.includes(v)) colors.push(v)
  }
  const shapes = []
  for (const s of chars.SPLSHAPE ?? []) {
    const v = (s.displayName || s.text || '').trim().toUpperCase()
    if (v && !shapes.includes(v)) shapes.push(v)
  }
  const sizes = []
  for (const s of chars.SPLSIZE ?? []) {
    const num = Number.parseFloat(String(s.value ?? s.text ?? '').replace(',', '.'))
    if (Number.isFinite(num) && num > 0) sizes.push(num)
  }
  const scores = []
  for (const s of chars.SPLSCORE ?? []) {
    const num = Number.parseInt(String(s.value ?? s.text ?? '').replace(/[^0-9]/g, ''), 10)
    if (Number.isFinite(num)) scores.push(num)
  }
  const imprints = []
  for (const i of chars.SPLIMPRINT ?? []) {
    const v = String(i.text ?? i.value ?? '').trim()
    if (v && !imprints.includes(v)) imprints.push(v)
  }
  return {
    colors,
    shapes,
    sizeMm: sizes.length ? Math.max(...sizes) : null,
    scoreValue: scores.length ? scores[0] : null,
    imprint: imprints[0] ?? null,
    rawCharacteristicCodes: Object.keys(chars).filter((k) => k.startsWith('SPL')),
  }
}

/**
 * Parse a DailyMed SPL XML document into product-level SPL records.
 * Only relevant oral-solid physical characteristics are extracted; full label
 * text is never persisted.
 */
export function parseSplLabel(xml) {
  const doc = parser.parse(xml)
  const root = doc?.document ?? {}
  const setId = String(root.setId?.['@_root'] ?? root.setId?.['@_value'] ?? root.setId ?? '').trim() || null
  const title = textOf(root.title)
  const publishedDate = effectiveDate(root.effectiveTime?.['@_value'] ?? root.effectiveTime?.low?.['@_value'])
  const mediaRefs = [...collectMediaRefs(root)].filter((n) => n && !/^structure\.jpg$/i.test(n))
  const products = []
  const seen = new Set()
  for (const item of collectProductItems(root)) {
    const rawInner = item.manufacturedProduct
    const inner = asArray(rawInner).find((x) => x && typeof x === 'object' && (x.code || x.formCode)) ?? asArray(rawInner)[0]
    if (!inner || typeof inner !== 'object') continue
    const ndcEntry = asArray(inner.code).find((c) => String(c?.['@_codeSystem'] ?? '').endsWith('6.69'))
    const ndc = String(ndcEntry?.['@_code'] ?? '').trim()
    if (!ndc) continue
    if (seen.has(ndc)) continue
    seen.add(ndc)
    const chars = parseCharacteristics(item.subjectOf)
    const genericName = textOf(inner.asEntityWithGeneric?.genericMedicine?.name) || null
    const brandName = textOf(inner.name) || null
    const dosageForm = String(inner.formCode?.['@_displayName'] ?? '').trim() || null
    const activeIngredients = []
    for (const ing of asArray(inner.ingredient)) {
      if (String(ing?.['@_classCode'] ?? '') !== 'ACTIB') continue
      const name = textOf(ing.ingredientSubstance?.name)
      const num = ing.quantity?.numerator
      const den = ing.quantity?.denominator
      const strength = num ? `${textOf(num?.['@_value'])} ${textOf(num?.['@_unit'])}${den ? `/${textOf(den?.['@_value'])}` : ''}`.trim() : ''
      if (name) activeIngredients.push({ name, strength })
    }
    products.push({
      ndc,
      brandName,
      genericName,
      dosageForm,
      activeIngredients,
      effectiveDate: publishedDate,
      mediaRefs,
      ...chars,
      source: { setId, title, publishedDate },
    })
  }
  return { setId, title, publishedDate, mediaRefs, products }
}

export { normalizeName }
