export const SOLID_FORM_ALLOW = /\b(?:TABLET|CAPSULE|CAPLET|PILL|LOZENGE)\b/i
export const NON_SOLID_FORM = /\b(?:INJECTION|INJECTABLE|CREAM|LOTION|OINTMENT|GEL|SOLUTION|SUSPENSION|SPRAY|PATCH|SUPPOSITORY|ENEMA|POWDER|GRANULE|INHAL|DROPS|SYRUP|ELIXIR|IMPLANT|DEVICE|KIT|AEROSOL|FOAM|SHAMPOO|SOAP|PASTE|STICK|TINCTURE|EMULSION|MAGMA|CONCENTRATE|GAS)\b/i

const ORAL_ROUTE = /^(ORAL|SUBLINGUAL|BUCCAL|OROPHARYNGEAL)(\b|,|\s|$)/i

export function isSolidDosageForm(form) {
  const f = String(form ?? '').trim()
  if (!f) return false
  if (!SOLID_FORM_ALLOW.test(f)) return false
  // Tablet film coatings and liquid-filled capsules remain oral solids.
  return !NON_SOLID_FORM.test(f.replace(/\bFILM COATED\b/gi, ''))
}

// Full-corpus eligibility: finished human oral solid-dose product listings.
// Non-oral solids (e.g. vaginal tablets) and unfinished/bulk listings are excluded.
export function isEligibleSolidOral(form, route) {
  if (!isSolidDosageForm(form)) return false
  const routes = (Array.isArray(route) ? route : [route]).filter(Boolean)
  return routes.some((r) => ORAL_ROUTE.test(String(r).trim()))
}

export function cleanString(v) {
  if (v == null) return null
  const s = String(v).replace(/\s+/g, ' ').trim()
  return s ? s : null
}

export function normalizeName(v) {
  return String(v ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

export function normalizeImprint(v) {
  const raw = String(v ?? '').toUpperCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  const compact = raw.replace(/[^A-Z0-9]+/g, '')
  const tokens = raw.split(/[^A-Z0-9]+/).map((t) => t.trim()).filter(Boolean)
  return { raw: raw.replace(/\s+/g, ' ').trim(), compact, tokens }
}

// Controlled transcription ambiguity map (only used for approximate matching).
export function ambiguityFold(v) {
  return String(v ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '')
    .replace(/O/g, '0')
    .replace(/I/g, '1')
    .replace(/B/g, '8')
    .replace(/S/g, '5')
    .replace(/[^A-Z0-9]/g, '')
}

export const CANONICAL_COLORS = ['WHITE', 'BLUE', 'PINK', 'YELLOW', 'ORANGE', 'GREEN', 'BROWN', 'GRAY', 'RED', 'PURPLE', 'TAN', 'BLACK', 'CLEAR', 'OTHER']

export function canonicalColor(c) {
  const s = String(c ?? '').trim().toUpperCase()
  if (!s) return null
  if (CANONICAL_COLORS.includes(s)) return s
  if (s === 'GREY' || s === 'SILVER') return 'GRAY'
  if (s === 'VIOLET' || s === 'LAVENDER' || s === 'MAGENTA') return 'PURPLE'
  if (s === 'BEIGE' || s === 'BUFF' || s === 'PEACH') return 'TAN'
  if (s === 'GOLD' || s === 'AMBER') return 'YELLOW'
  if (s === 'MAROON' || s === 'CORAL' || s === 'ROSE') return 'PINK'
  return 'OTHER'
}

export const CANONICAL_SHAPES = ['ROUND', 'OVAL', 'CAPSULE', 'OBLONG', 'SQUARE', 'TRIANGLE', 'DIAMOND', 'RECTANGLE', 'PENTAGON', 'HEXAGON', 'OCTAGON', 'TEAR', 'HEART', 'BARREL', 'BULLET', 'OTHER']

export function canonicalShape(s) {
  const v = String(s ?? '').trim().toUpperCase()
  if (!v) return null
  if (CANONICAL_SHAPES.includes(v)) return v
  if (v.includes('ROUND') || v === 'CIRCLE' || v === 'DISK') return 'ROUND'
  if (v.includes('OVAL') || v.includes('ELLIP')) return 'OVAL'
  if (v.includes('CAPSULE')) return 'CAPSULE'
  if (v.includes('OBLONG')) return 'OBLONG'
  if (v.includes('SQUARE')) return 'SQUARE'
  if (v.includes('TRIANG')) return 'TRIANGLE'
  if (v.includes('DIAMOND') || v.includes('RHOMB')) return 'DIAMOND'
  if (v.includes('RECTANG')) return 'RECTANGLE'
  if (v.includes('PENTAGON')) return 'PENTAGON'
  if (v.includes('HEXAGON')) return 'HEXAGON'
  if (v.includes('OCTAGON')) return 'OCTAGON'
  if (v.includes('TEAR') || v.includes('DROP')) return 'TEAR'
  if (v.includes('HEART')) return 'HEART'
  if (v.includes('BARREL')) return 'BARREL'
  if (v.includes('BULLET')) return 'BULLET'
  return 'OTHER'
}

export function scoringLabel(scoreValue) {
  if (scoreValue == null || !Number.isFinite(Number(scoreValue))) return null
  const n = Number(scoreValue)
  if (n <= 1) return 'Not scored'
  return `Scored (${n})`
}

export function ndcDigits(v) {
  return String(v ?? '').replace(/[^0-9]/g, '')
}

export function fmtDateCompact(v) {
  const s = String(v ?? '').replace(/[^0-9]/g, '')
  if (s.length !== 8) return cleanString(v)
  return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`
}
