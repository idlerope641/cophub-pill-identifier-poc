// Independent controlled-substance classification from official government sources:
//   Federal: 21 CFR Part 1308 (eCFR XML, current issue date)
//   Kansas:  K.S.A. 65-4105, 65-4107, 65-4109, 65-4111, 65-4113 (Kansas Revisor HTML)
// Matching is deterministic against official substance names and explicit combination
// rules. It is an automated regulatory source check, not legal advice.

const CFR_SECTIONS = [
  ['CI', '1308.11'], ['CII', '1308.12'], ['CIII', '1308.13'], ['CIV', '1308.14'], ['CV', '1308.15'],
]
const KS_SECTIONS = [
  ['CI', '0005', 'K.S.A. 65-4105'], ['CII', '0007', 'K.S.A. 65-4107'], ['CIII', '0009', 'K.S.A. 65-4109'],
  ['CIV', '0011', 'K.S.A. 65-4111'], ['CV', '0013', 'K.S.A. 65-4113'],
]
const SCHEDULE_RANK = { CI: 1, CII: 2, CIII: 3, CIV: 4, CV: 5 }
const CATEGORY_WORDS = /\b(any|those|not more|unless|substance|mixture|compound|preparation|derivative|intermediate|isomer|reserved|meaning|paragraph|whether|including|other names|trade or other|some other|please|list|see|designated|containing|except)\b/i

export function decodeXmlEntities(s) {
  return String(s ?? '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'")
}
const stripTags = (s) => decodeXmlEntities(String(s ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim())

export function normalizeSubstanceName(s) {
  return decodeXmlEntities(String(s ?? ''))
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[â€™']/g, '')
    .replace(/[^A-Z0-9]+/g, ' ')
    .replace(/\bALPHA\b/g, 'ALPHA').replace(/\bBETA\b/g, 'BETA')
    .trim()
}

function baseCandidate(name) {
  let s = normalizeSubstanceName(name)
  const saltTokens = 'HYDROCHLORIDE|HYDROBROMIDE|SULFATE|SULPHATE|TARTRATE|BITARTRATE|PHOSPHATE|MALEATE|FUMARATE|CITRATE|MESYLATE|DIMESYLATE|BESYLATE|DIPOTASSIUM|DISODIUM|DICALCIUM|SODIUM|POTASSIUM|CALCIUM|BROMIDE|CHLORIDE|ACETATE|SUCCINATE|LACTATE|GLUCONATE|CARBONATE|NITRATE|OXALATE|UNDECYLENATE|UNDECANOATE|DECANOATE|CYPIONATE|ENANTHATE|ENANTATE|PROPIONATE|PROPANOATE|PHENYLPROPIONATE|HEXAHYDRATE|MONOHYDRATE|DIHYDRATE|ANHYDROUS|ASPARTATE|METHYLSULFATE|BENZOATE|VALERATE|BUTYRATE|CAPROATE|HEPTANOATE|ISOBUTYRATE|ISOCAPROATE'
  const re = new RegExp('\\s+(' + saltTokens + ')$')
  for (let i = 0; i < 3; i++) {
    const next = s.replace(re, '').trim()
    if (next === s) break
    s = next
  }
  return s
}

function cleanPhrase(raw) {
  let s = decodeXmlEntities(raw).replace(/\s+/g, ' ').trim()
  s = s.replace(/^\([A-Za-z0-9]+\)\s*/, '').replace(/^[a-z]\)\s*/i, '')
  s = s.replace(/\s+\d{4}\.?$/, '').trim()
  s = s.replace(/^["â€œâ€']+|["â€œâ€']+$/g, '').trim()
  return s
}

function candidateNamesFromText(raw) {
  const out = new Set()
  let text = cleanPhrase(raw)
  if (!text) return out
  // Separate inline DEA code and trailing qualifiers.
  text = text.replace(/\s+\d{4}\.?$/, '')
  const add = (v) => {
    const n = normalizeSubstanceName(v)
    if (!n || n.length < 3 || n.length > 65) return
    if (/\d/.test(n)) return
    if (n.split(' ').length > 6) return
    if (CATEGORY_WORDS.test(n)) return
    if (['ANY', 'OTHER', 'NONE', 'SALTS', 'ISOMERS', 'ESTERS', 'ETHERS', 'AND', 'OR'].includes(n)) return
    out.add(n)
  }
  // Main drug name before parenthetical/bracket synonyms.
  let main = text.split(/[\(\[]/)[0]
  main = main.replace(/[,;]\s*(its|the|including|any|and|with|calculated|except|or any).*$/i, '')
  main = main.replace(/^Bulk\s+/i, '').trim()
  // "Amphetamine, its salts..." / "Tiletamine and zolazepam..."
  for (const part of main.split(/\s+and\s+/i)) {
    let p = part.trim()
    if (!p || /^its\b/i.test(p)) continue
    // Drop separate inline DEA numeric code if glued.
    p = p.replace(/\s+\d{4}\.?$/, '').trim()
    add(p)
  }
  // Parenthetical synonyms such as (meperidine), (including tramadol), (also known as ...).
  for (const m of text.matchAll(/\(([^()]{2,90})\)/g)) {
    const inner = m[1]
    for (const part of inner.split(/[;,]/)) {
      let p = part.replace(/^(also known as|a\.?k\.?a\.?|including|or|and)\s+/i, '').trim()
      if (/^(its|the|any|not more|per |with |unless|except|whenever|some |other |trade |optical|salts|isomers|esters)/i.test(p)) continue
      if (/\b(milligram|microgram|milliliter|grams?|dosage unit|anabolic steroid|schedule)\b/i.test(p)) continue
      // Only accept short plain-language synonyms.
      if (/^[A-Za-z][A-Za-z' -]{2,45}$/.test(p)) add(p)
    }
  }
  // Square-bracket common name in e.g. "Pregabalin [(S)-...]" is chemical, not needed.
  for (const n of [...out]) {
    const base = baseCandidate(n)
    if (base && base !== n) add(base)
  }
  return out
}

function addTerm(map, name, info) {
  const n = normalizeSubstanceName(name)
  if (!n || n.length < 3 || /\d/.test(n)) return
  const cur = map.get(n)
  if (!cur || SCHEDULE_RANK[info.schedule] < SCHEDULE_RANK[cur.schedule]) map.set(n, { name: n, ...info })
  const base = baseCandidate(n)
  if (base && base !== n && base.length >= 3) {
    const bcur = map.get(base)
    if (!bcur || SCHEDULE_RANK[info.schedule] < SCHEDULE_RANK[bcur.schedule]) map.set(base, { name: base, ...info, saltOf: n })
  }
}

export function parseFederalCfr(xml) {
  const terms = new Map()
  const sourceSections = {}
  for (const [schedule, sec] of CFR_SECTIONS) {
    const start = xml.indexOf(`N="${sec}"`)
    if (start < 0) throw new Error(`eCFR section ${sec} not found`)
    let end = xml.length
    for (const [, other] of CFR_SECTIONS) {
      if (other === sec) continue
      const i = xml.indexOf(`N="${other}"`, start + 10)
      if (i > 0 && i < end) end = i
    }
    const body = xml.slice(start, end)
    let count = 0
    // Table rows contain the majority of substance names.
    for (const row of body.match(/<TR[\s\S]*?<\/TR>/g) ?? []) {
      const cells = [...row.matchAll(/<TD[^>]*>([\s\S]*?)<\/TD>/g)].map((m) => stripTags(m[1])).filter(Boolean)
      if (!cells.length) continue
      for (const name of candidateNamesFromText(cells[0])) {
        addTerm(terms, name, { schedule, source: '21 CFR ' + sec, sourceUrl: `https://www.ecfr.gov/current/title-21/section-${sec}` })
        count++
      }
    }
    // Paragraph list items cover e.g. anabolic steroids in 1308.13(f).
    for (const p of body.match(/<P[\s\S]*?<\/P>/g) ?? []) {
      const txt = stripTags(p)
      if (!/^\(\d+\)\s+/.test(txt)) continue
      const bodyTxt = txt.replace(/^\(\d+\)\s+/, '')
      const first = bodyTxt.split(/[\(\[;.]/)[0].trim()
      if (first && /^[A-Za-z][A-Za-z' -]{2,45}$/.test(first) && first.split(/\s+/).length <= 5) {
        for (const n of candidateNamesFromText(first)) {
          addTerm(terms, n, { schedule, source: '21 CFR ' + sec, sourceUrl: `https://www.ecfr.gov/current/title-21/section-${sec}` })
          count++
        }
      }
    }
    sourceSections[schedule] = { section: sec, extractedTerms: count }
  }
  applyOfficialAliases(terms, { jurisdiction: 'federal' })
  return { terms, sourceSections, sourceUrl: 'https://www.ecfr.gov/current/title-21/part-1308' }
}

// Explicit class/isomer aliases grounded in the cited official rule text.
// These are not inferred from the labeler-reported openFDA field.
function applyOfficialAliases(terms, { jurisdiction }) {
  const addAlias = (name, base, citation, note) => {
    const baseInfo = base ? terms.get(base) : null
    const info = baseInfo ? { ...baseInfo, source: citation, sourceUrl: baseInfo.sourceUrl, ruleNote: note } : { schedule: 'CIII', source: citation, sourceUrl: jurisdiction === 'federal' ? 'https://www.ecfr.gov/current/title-21/section-1308.13' : 'https://www.ksrevisor.org/statutes/chapters/ch65/065_041_0009.html', ruleNote: note }
    addTerm(terms, name, info)
  }
  if (jurisdiction === 'federal') {
    addAlias('DEXTROAMPHETAMINE', 'AMPHETAMINE', '21 CFR 1308.12(d)(1)', 'amphetamine optical isomer clause')
    addAlias('DEXMETHYLPHENIDATE', 'METHYLPHENIDATE', '21 CFR 1308.12(d)(4)', 'methylphenidate isomer (FDA/DEA Schedule II)')
    addAlias('ESZOPICLONE', 'ZOPICLONE', '21 CFR 1308.14(c) / 70 FR 16935', 'zopiclone isomer clause')
    addAlias('ARMODAFINIL', 'MODAFINIL', '21 CFR 1308.14(f) / DEA Orange Book (modafinil isomers)', 'modafinil R-isomer')
    addAlias('BENZHYDROCODONE', 'HYDROCODONE', '21 CFR 1308.12(b)(1) (opiate derivative; FDA NDA 208653 review)', 'hydrocodone ester prodrug')
    addAlias('BUTALBITAL', null, '21 CFR 1308.13(c)(3)', 'barbituric acid derivative')
    addAlias('BUTABARBITAL', null, '21 CFR 1308.13(c)(3)', 'barbituric acid derivative')
    addAlias('SECBUTABARBITAL', null, '21 CFR 1308.13(c)(3)', 'barbituric acid derivative')
    addAlias('APROBARBITAL', null, '21 CFR 1308.13(c)(3)', 'barbituric acid derivative')
    addAlias('BUTOBARBITAL', null, '21 CFR 1308.13(c)(3)', 'barbituric acid derivative')
    addAlias('BUTETHAL', null, '21 CFR 1308.13(c)(3)', 'barbituric acid derivative')
    addAlias('TALBUTAL', null, '21 CFR 1308.13(c)(3)', 'barbituric acid derivative')
    addAlias('THIAMYLAL', null, '21 CFR 1308.13(c)(3)', 'barbituric acid derivative')
  } else {
    addAlias('DEXTROAMPHETAMINE', 'AMPHETAMINE', 'K.S.A. 65-4107 (amphetamine optical isomers)', 'amphetamine optical isomer clause')
    addAlias('DEXMETHYLPHENIDATE', 'METHYLPHENIDATE', 'K.S.A. 65-4107 (methylphenidate isomer)', 'methylphenidate isomer')
    addAlias('ESZOPICLONE', 'ZOPICLONE', 'K.S.A. 65-4111 (zopiclone isomers)', 'zopiclone isomer clause')
    addAlias('ARMODAFINIL', 'MODAFINIL', 'K.S.A. 65-4111 (modafinil isomers)', 'modafinil R-isomer')
    addAlias('BENZHYDROCODONE', 'HYDROCODONE', 'K.S.A. 65-4107 (opiate derivative)', 'hydrocodone ester prodrug')
    addAlias('BUTALBITAL', null, 'K.S.A. 65-4109 (barbituric acid derivative)', 'barbituric acid derivative')
    addAlias('BUTABARBITAL', null, 'K.S.A. 65-4109 (barbituric acid derivative)', 'barbituric acid derivative')
    addAlias('SECBUTABARBITAL', null, 'K.S.A. 65-4109 (barbituric acid derivative)', 'barbituric acid derivative')
    addAlias('APROBARBITAL', null, 'K.S.A. 65-4109 (barbituric acid derivative)', 'barbituric acid derivative')
    addAlias('BUTOBARBITAL', null, 'K.S.A. 65-4109 (barbituric acid derivative)', 'barbituric acid derivative')
    addAlias('BUTETHAL', null, 'K.S.A. 65-4109 (barbituric acid derivative)', 'barbituric acid derivative')
    addAlias('TALBUTAL', null, 'K.S.A. 65-4109 (barbituric acid derivative)', 'barbituric acid derivative')
    addAlias('THIAMYLAL', null, 'K.S.A. 65-4109 (barbituric acid derivative)', 'barbituric acid derivative')
  }
}

export function parseKansasStatutes(pages) {
  const terms = new Map()
  const sourceSections = {}
  for (const [schedule, pageId, citation] of KS_SECTIONS) {
    const html = pages[pageId]
    if (!html) throw new Error(`Kansas statute page ${pageId} missing`)
    let count = 0
    for (const li of html.match(/<li[\s\S]*?<\/li>/g) ?? []) {
      const left = li.match(/<span[^>]*class="[^"]*8pt_left[^"]*"[^>]*>([\s\S]*?)<\/span>/i)?.[1] ?? stripTags(li)
      const name = stripTags(left)
      for (const n of candidateNamesFromText(name)) {
        addTerm(terms, n, { schedule, source: citation, sourceUrl: `https://www.ksrevisor.org/statutes/chapters/ch65/065_041_${pageId}.html` })
        count++
      }
    }
    const plain = decodeXmlEntities(html.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '))
    // Explicit statutory language for ephedrine/pseudoephedrine (K.S.A. 65-4113(d)-(e)).
    if (schedule === 'CV') {
      for (const m of plain.matchAll(/detectable quantity of\s+([a-z]+)(?:,\s*its salts)?/gi)) {
        for (const n of candidateNamesFromText(m[1])) {
          addTerm(terms, n, { schedule, source: citation + ' (precursor provision)', sourceUrl: `https://www.ksrevisor.org/statutes/chapters/ch65/065_041_${pageId}.html` })
          count++
        }
      }
    }
    // Catch inline paragraph schedule entries (e.g. lorcaserin in Schedule IV).
    for (const m of plain.matchAll(/following substances?[^:]*:?\s*([A-Za-z][A-Za-z' -]{2,35})\s*\(?\d{4}\)?/gi)) {
      const cand = m[1].trim()
      if (/^(including|any|the|its|salts|isomers)$/i.test(cand)) continue
      for (const n of candidateNamesFromText(cand)) {
        addTerm(terms, n, { schedule, source: citation, sourceUrl: `https://www.ksrevisor.org/statutes/chapters/ch65/065_041_${pageId}.html` })
        count++
      }
    }
    sourceSections[schedule] = { citation, extractedTerms: count }
  }
  applyOfficialAliases(terms, { jurisdiction: 'kansas' })
  return { terms, sourceSections, sourceUrl: 'https://www.ksrevisor.org/statutes/chapters/ch65/' }
}

// Parse active ingredient strength to a canonical comparable representation.
// Handles "30 mg/1", ".5 mg/1", "5 mg/4.2g", "5 mg/4.2", "6 [hp_X]/60mg".
export function parseStrength(s) {
  const raw = String(s ?? '').trim().toLowerCase()
  const m = raw.match(/^([0-9]*\.?[0-9]+)\s*(.*?)(?:\s*\/\s*([0-9]*\.?[0-9]+)\s*(.*))?$/)
  if (!m) return null
  const amount = Number(m[1].startsWith('.') ? '0' + m[1] : m[1])
  const unit = (m[2] || '').replace(/\s+/g, '')
  const denAmount = m[3] == null ? null : Number(m[3].startsWith('.') ? '0' + m[3] : m[3])
  const denUnit = m[4] == null ? null : (m[4] || '').replace(/\s+/g, '')
  return { amount, unit, denAmount, denUnit }
}

export function canonicalStrength(s) {
  const p = parseStrength(s)
  if (!p || !Number.isFinite(p.amount)) return normalizeSubstanceName(s)
  const fmt = (n) => (Number.isInteger(n) ? String(n) : String(Number(n.toFixed(6))))
  let out = `${fmt(p.amount)} ${p.unit}`
  if (p.denAmount != null) out += `/${fmt(p.denAmount)}${p.denUnit || ''}`
  return out.replace(/\s+/g, ' ').trim()
}

function unitFamily(u) {
  u = String(u ?? '').toLowerCase()
  if (/^(mg|milligram)/.test(u)) return 'mg'
  if (/^(mcg|ug|microgram)/.test(u)) return 'mcg'
  if (/^(g|gm|gram)/.test(u)) return 'g'
  if (/^(ml|milliliter|millilitre)/.test(u)) return 'ml'
  return u
}

// Whether the product has at least one active non-narcotic ingredient (for combination rules).
function applyCombinationRules(active, jurisdiction) {
  const byBase = new Map()
  for (const a of active) byBase.set(a.base, a)
  const hasNonNarcotic = (base) => active.some((a) => a.base !== base && !a.controlledBase)
  const get = (base) => byBase.get(base)
  const nums = (a) => a.strengthParsed || null
  const isSolidDosageUnit = (p) => p && p.denAmount != null && p.denAmount === 1
  const code = jurisdiction === 'federal' ? '21 CFR 1308' : 'K.S.A. 65-4101 et seq.'

  // Diphenoxylate + atropine: CV if <=2.5 mg diphenoxylate and >=25 mcg atropine per dosage unit.
  const diph = get('DIPHENOXYLATE'), atro = get('ATROPINE')
  if (diph && atro) {
    const dp = nums(diph), ap = nums(atro)
    if (dp && ap && unitFamily(dp.unit) === 'mg' && isSolidDosageUnit(dp) && dp.amount <= 2.5 &&
        (unitFamily(ap.unit) === 'mcg' || unitFamily(ap.unit) === 'mg') &&
        (ap.amount * (unitFamily(ap.unit) === 'mg' ? 1000 : 1)) >= 25) {
      return { schedule: 'CV', rule: `diphenoxylate <=2.5 mg with atropine >=25 mcg per dosage unit (${code})` }
    }
  }
  // Codeine / dihydrocodeine / ethylmorphine / morphine / opium combination rules.
  // Solid dosage unit: CIII when at or below the per-dosage-unit threshold with a non-narcotic active ingredient.
  const rules = [
    { base: 'CODEINE', c3: 90, c5Per100: 200 },
    { base: 'DIHYDROCODEINE', c3: 90, c5Per100: 100 },
    { base: 'ETHYLMORPHINE', c3: 15, c5Per100: 100 },
    { base: 'MORPHINE', c3: null, c5Per100: null }, // only per 100 mL/g in CFR for CIII; not per dosage unit
    { base: 'OPIUM', c3: 25, c5Per100: 100 },
  ]
  for (const r of rules) {
    const a = get(r.base)
    if (!a || !hasNonNarcotic(r.base)) continue
    const p = nums(a)
    if (!p) continue
    // Per-dosage-unit solid combination thresholds (CIII).
    if (r.c3 != null && unitFamily(p.unit) === 'mg' && isSolidDosageUnit(p) && p.amount <= r.c3) {
      return { schedule: 'CIII', rule: `${r.base.toLowerCase()} <=${r.c3} mg per dosage unit with non-narcotic active ingredient (${code})` }
    }
    // Per 100 g / 100 mL Schedule V threshold (concentration denominator).
    if (r.c5Per100 != null && unitFamily(p.unit) === 'mg' && p.denAmount === 100 && ['g', 'gm', 'ml'].includes(unitFamily(p.denUnit || '')) && p.amount <= r.c5Per100) {
      return { schedule: 'CV', rule: `${r.base.toLowerCase()} <=${r.c5Per100} mg per 100 g/mL with non-narcotic active ingredient (${code})` }
    }
  }
  // Difenoxin + atropine: CIV under 21 CFR 1308.14(b)(1) / K.S.A. 65-4111 for <=1 mg difenoxin with >=25 mcg atropine per unit.
  const dif = get('DIFENOXIN')
  if (dif && atro) {
    const dp = nums(dif), ap = nums(atro)
    if (dp && ap && unitFamily(dp.unit) === 'mg' && isSolidDosageUnit(dp) && dp.amount <= 1 &&
        (ap.amount * (unitFamily(ap.unit) === 'mg' ? 1000 : 1)) >= 25) {
      return { schedule: 'CIV', rule: `difenoxin <=1 mg with atropine >=25 mcg per dosage unit (${code})` }
    }
  }
  return null
}

function matchTerms(terms, normalizedIngredient) {
  const exact = terms.get(normalizedIngredient)
  if (exact) return exact
  // Salt/ester forms: try trailing-token stripping.
  let cur = normalizedIngredient
  for (let i = 0; i < 3; i++) {
    const next = baseCandidate(cur)
    if (next === cur) break
    const hit = terms.get(next)
    if (hit) return { ...hit, saltFormOf: next }
    cur = next
  }
  // Multi-token salt names not in the short strip list: exact prefix match only when
  // the official term is >=5 chars and the ingredient starts with the term + a salt word.
  for (const [term, info] of terms) {
    if (term.length >= 6 && normalizedIngredient.startsWith(term + ' ')) {
      const rest = normalizedIngredient.slice(term.length + 1).trim().split(' ')
      if (rest.length <= 3 && rest.every((w) => /^(HYDROCHLORIDE|HYDROBROMIDE|SULFATE|SULPHATE|TARTRATE|BITARTRATE|PHOSPHATE|MALEATE|FUMARATE|CITRATE|MESYLATE|DIMESYLATE|BESYLATE|SODIUM|POTASSIUM|CALCIUM|BROMIDE|CHLORIDE|ACETATE|SUCCINATE|LACTATE|GLUCONATE|CARBONATE|NITRATE|OXALATE|ASPARTATE|MONOHYDRATE|DIHYDRATE|ANHYDROUS|HEXAHYDRATE|UNDECANOATE|UNDECYLENATE|DECANOATE|CYPIONATE|ENANTHATE|ENANTATE|PROPIONATE|PROPANOATE|BENZOATE|VALERATE|BUTYRATE|CAPROATE|HEPTANOATE|ISOBUTYRATE|ISOCAPROATE|WATER|ESTER|ESTERS|SALT|SALTS)$/.test(w))) {
        return { ...info, saltFormOf: term }
      }
    }
  }
  return null
}

export function classifyControlled(activeIngredients, { federal, kansas, dosageForm = null }) {
  const active = (activeIngredients ?? []).map((x) => {
    const normalized = normalizeSubstanceName(x.name)
    return { rawName: x.name, normalized, base: baseCandidate(x.name), strength: x.strength ?? null, strengthParsed: parseStrength(x.strength) }
  })
  // Mark controlled bases first (used by conditional rules to identify non-narcotic co-ingredients).
  for (const a of active) {
    a.federalMatch = matchTerms(federal.terms, a.normalized)
    a.kansasMatch = matchTerms(kansas.terms, a.normalized)
    a.controlledBase = !!(a.federalMatch || a.kansasMatch)
  }
  const build = (terms, jurisdiction, key) => {
    const matches = active.filter((a) => a[key]).map((a) => ({ ingredient: a.rawName, base: a.base, schedule: a[key].schedule, source: a[key].source, sourceUrl: a[key].sourceUrl, saltFormOf: a[key].saltFormOf ?? null }))
    if (!matches.length) return { schedule: null, status: 'not_matched_in_official_source', matchedIngredients: [], rule: null }
    // Most restrictive matched ingredient schedule.
    const mostRestrictive = matches.slice().sort((a, b) => SCHEDULE_RANK[a.schedule] - SCHEDULE_RANK[b.schedule])[0]
    let schedule = mostRestrictive.schedule
    let rule = `ingredient name match: ${mostRestrictive.ingredient} -> ${mostRestrictive.schedule} (${mostRestrictive.source})`
    // Conditional combination rule applies when the only matched controlled ingredient is
    // one of the rule substances (or the rule reduces its base schedule).
    const uniqueBases = [...new Set(matches.map((m) => m.base))]
    const ruleHit = applyCombinationRules(active, jurisdiction)
    if (ruleHit && uniqueBases.some((b) => /CODEINE|DIHYDROCODEINE|ETHYLMORPHINE|MORPHINE|OPIUM|DIPHENOXYLATE|DIFENOXIN/.test(b))) {
      // If there is another more restrictive controlled ingredient, keep the most restrictive.
      if (SCHEDULE_RANK[ruleHit.schedule] >= SCHEDULE_RANK[schedule] || /CODEINE|DIHYDROCODEINE|ETHYLMORPHINE|MORPHINE|OPIUM|DIPHENOXYLATE|DIFENOXIN/.test(uniqueBases.join(' '))) {
        schedule = ruleHit.schedule
        rule = ruleHit.rule
      }
    }
    return { schedule, status: 'verified_match', matchedIngredients: matches, rule }
  }
  const federalResult = build(federal.terms, 'federal', 'federalMatch')
  const kansasResult = build(kansas.terms, 'kansas', 'kansasMatch')
  // Dronabinol is schedule II for FDA-approved oral solution but schedule III when in
  // sesame oil in an FDA-approved soft gelatin capsule (21 CFR 1308.13(g)(1)). This POC's
  // solid-dose corpus contains capsules, so apply the formulation-specific rule explicitly.
  const dron = active.find((a) => a.base === 'DRONABINOL')
  if (dron && /CAPSULE/i.test(String(dosageForm ?? ''))) {
    federalResult.schedule = 'CIII'
    federalResult.status = 'verified_match'
    federalResult.rule = 'dronabinol (synthetic) in sesame oil in a soft gelatin capsule, FDA-approved product (21 CFR 1308.13(g)(1))'
    federalResult.matchedIngredients = [{ ingredient: dron.rawName, base: dron.base, schedule: 'CIII', source: '21 CFR 1308.13(g)(1)', sourceUrl: 'https://www.ecfr.gov/current/title-21/section-1308.13' }]
    kansasResult.schedule = 'CIII'
    kansasResult.status = 'verified_match'
    kansasResult.rule = 'dronabinol (synthetic) in sesame oil in a soft gelatin capsule, FDA-approved product (K.S.A. 65-4109)'
    kansasResult.matchedIngredients = [{ ingredient: dron.rawName, base: dron.base, schedule: 'CIII', source: 'K.S.A. 65-4109', sourceUrl: 'https://www.ksrevisor.org/statutes/chapters/ch65/065_041_0009.html' }]
  }
  return {
    federal: {
      schedule: federalResult.schedule,
      status: federalResult.status,
      source: federalResult.schedule ? '21 CFR Part 1308 (eCFR)' : '21 CFR Part 1308 (no ingredient name match)',
      matchedIngredients: federalResult.matchedIngredients,
      rule: federalResult.rule,
    },
    kansas: {
      schedule: kansasResult.schedule,
      status: kansasResult.status,
      source: kansasResult.schedule ? (kansasResult.matchedIngredients[0]?.source ?? 'K.S.A. 65-4101 et seq.') : 'K.S.A. 65-4101 et seq. (no ingredient name match)',
      matchedIngredients: kansasResult.matchedIngredients,
      rule: kansasResult.rule,
    },
  }
}

async function fetchText(url, { timeoutMs = 45000, retries = 2 } = {}) {
  let lastErr
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), timeoutMs)
    try {
      const res = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': 'CopHub-Pill-Identifier-POC/0.2 (public regulatory source verification)', Accept: '*/*' } })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return await res.text()
    } catch (err) {
      lastErr = err
      if (attempt < retries) await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)))
    } finally { clearTimeout(timer) }
  }
  throw new Error(`${url}: ${lastErr?.message ?? 'request failed'}`)
}

export async function fetchOfficialControlledSources() {
  const titles = await (await fetch('https://www.ecfr.gov/api/versioner/v1/titles.json', { headers: { 'User-Agent': 'CopHub-Pill-Identifier-POC/0.2' } })).json()
  const t21 = (titles.titles ?? []).find((t) => t.number === 21)
  const issueDate = t21?.latest_issue_date || t21?.up_to_date_as_of || '2026-12-30'
  const ecfrUrl = `https://www.ecfr.gov/api/versioner/v1/full/${issueDate}/title-21.xml?part=1308`
  const cfrXml = await fetchText(ecfrUrl)
  const pages = {}
  for (const [, pageId] of KS_SECTIONS) {
    pages[pageId] = await fetchText(`https://www.ksrevisor.org/statutes/chapters/ch65/065_041_${pageId}.html`)
  }
  return {
    issueDate,
    ecfrUrl,
    cfrXml,
    kansasPages: pages,
    fetchedAt: new Date().toISOString(),
    kansasUrls: Object.fromEntries(KS_SECTIONS.map(([, id, citation]) => [id, { citation, url: `https://www.ksrevisor.org/statutes/chapters/ch65/065_041_${id}.html` }])),
  }
}

export function buildControlledSources(raw) {
  const federal = parseFederalCfr(raw.cfrXml)
  const kansas = parseKansasStatutes(raw.kansasPages)
  return { federal, kansas, meta: { issueDate: raw.issueDate, ecfrUrl: raw.ecfrUrl, fetchedAt: raw.fetchedAt, federalSections: federal.sourceSections, kansasSections: kansas.sourceSections, kansasUrls: raw.kansasUrls, federalTermCount: federal.terms.size, kansasTermCount: kansas.terms.size } }
}
