// Audit of source conflicts: resolves the legacy 53-record baseline where the full
// pipeline has evidence, and summaries all remaining/resolved source variances.
import fs from 'node:fs/promises'
import path from 'node:path'
import { loadPartition, readJson, ROOT } from './lib/load-data.mjs'

const legacy = JSON.parse(await fs.readFile(path.join(ROOT, 'docs', 'legacy-sample-conflicts.json'), 'utf8'))
const meta = await readJson('meta.json')
const all = [...await loadPartition('current.json'), ...await loadPartition('historical.json')]
const byId = new Map(all.map((r) => [r.id, r]))
const rows = []
for (const old of legacy.records) {
  const rec = byId.get(old.id)
  if (!rec) { rows.push({ id: old.id, status: 'not in current published snapshot', fields: old.conflicts.map((c) => c.field) }); continue }
  const still = (rec.conflicts ?? []).filter((c) => old.conflicts.some((o) => o.field === c.field))
  const resolved = (rec.sourceVariances ?? []).filter((v) => old.conflicts.some((o) => o.field === v.field))
  if (still.length) rows.push({ id: old.id, status: 'UNRESOLVED', fields: still.map((c) => c.field), detail: still })
  else if (resolved.length) rows.push({ id: old.id, status: 'resolved with explicit evidence rule', fields: resolved.map((v) => v.field), resolution: [...new Set(resolved.map((v) => v.resolution))] })
  else rows.push({ id: old.id, status: 'not re-flagged in current source join', fields: old.conflicts.map((c) => c.field) })
}
const count = (s) => rows.filter((r) => r.status === s).length
const legacyIds = new Set(legacy.records.map((r) => r.id))
const allResolved = all.flatMap((r) => (r.sourceVariances ?? []).map((v) => ({ id: r.id, field: v.field, resolution: v.resolution })))
const allUnresolved = all.flatMap((r) => (r.conflicts ?? []).map((c) => ({ id: r.id, field: c.field, openFda: c.openFda, dailyMed: c.dailyMed, note: c.note })))
const tally = (arr, key) => { const m = {}; for (const x of arr) m[x[key]] = (m[x[key]] ?? 0) + 1; return m }
const lines = []
lines.push('# Source Conflict Resolution Audit')
lines.push('')
lines.push(`Generated: ${meta.generatedAt}`)
lines.push('')
lines.push('## Summary')
lines.push('')
lines.push(`- **Legacy baseline (original 343-record sample):** ${legacy.countRecords} records with ${legacy.countConflicts} flagged conflicts.`)
lines.push(`- Resolved with explicit evidence rules: **${count('resolved with explicit evidence rule')} / ${legacy.countRecords}** records.`)
lines.push(`- Still unresolved: **${count('UNRESOLVED')}**.`)
lines.push(`- Not re-flagged in the current source join (source label unavailable/not fetched or no comparison): **${count('not re-flagged in current source join')}**.`)
lines.push(`- Not present in current published snapshot: **${count('not in current published snapshot')}**.`)
lines.push('')
lines.push(`- **Full dataset:** ${meta.counts.totalRecords} records; unresolved source conflicts: **${allUnresolved.length}** across **${all.filter((r) => r.conflicts?.length).length}** records; resolved naming/formatting/completeness variances: **${allResolved.length}** across **${all.filter((r) => r.sourceVariances?.length).length}** records.`)
lines.push(`- Resolved variance fields: \`${JSON.stringify(tally(allResolved, 'field'))}\``)
lines.push(`- Unresolved conflict fields: \`${JSON.stringify(tally(allUnresolved, 'field'))}\``)
lines.push('')
lines.push('## Resolution rules (explicit, reversible, both values retained)')
lines.push('')
lines.push('| Field | Evidence rule | Outcome |')
lines.push('|---|---|---|')
lines.push('| Brand name | DailyMed SPL product name is a shorter/variant word-subset of the full openFDA NDC listing brand name (e.g. Focalin XR vs Focalin, SEROQUEL XR vs SEROQUEL, TYLENOL Extra Strength vs TYLENOL) | Resolved as naming variant; openFDA NDC listing name is primary, both values retained in source variances. Non-subset differences remain unresolved. |')
lines.push('| Generic name | Same word-subset naming-variant test | Resolved as naming variant; openFDA primary. Other differences remain unresolved. |')
lines.push('| Dosage form | One normalized form description contains the other or differs only by qualifier/granularity | Resolved to openFDA listing form; both retained. Other differences remain unresolved. |')
lines.push('| Strength / ingredients | (a) numeric formatting only (.25 vs 0.25); implied denominator units (mg/4.2 vs mg/4.2g); or (b) DailyMed SPL product entry lists a subset of a multi-ingredient openFDA combination listing | Resolved with the openFDA complete canonical strength as primary; both retained. True ingredient/strength differences are NOT resolved and remain flagged. |')
lines.push('| Physical appearance change between syncs | Prior verified appearance preserved as a separate historical/superseded record | Retained as historical; current record flagged with the change. |')
lines.push('')
lines.push('## Legacy 53-record baseline results')
lines.push('')
lines.push('| NDC ID | Baseline fields | Result | Resolution |')
lines.push('|---|---|---|---|')
for (const r of rows) lines.push(`| \`${r.id}\` | ${r.fields.join(', ')} | ${r.status} | ${[...new Set(r.resolution ?? [])].join(', ') || '—'} |`)
lines.push('')
lines.push('## Remaining unresolved source conflicts (full dataset)')
lines.push('')
if (!allUnresolved.length) lines.push('None.')
else {
  lines.push('| Record | Field | openFDA | DailyMed | Note |')
  lines.push('|---|---|---|---|---|')
  for (const c of allUnresolved.slice(0, 200)) lines.push(`| \`${c.id}\` | ${c.field} | ${String(c.openFda ?? '').replace(/\|/g, '/')} | ${String(c.dailyMed ?? '').replace(/\|/g, '/')} | ${String(c.note ?? '').replace(/\|/g, '/')} |`)
  if (allUnresolved.length > 200) lines.push(`\n_Showing first 200 of ${allUnresolved.length}; full list is in the published dataset records._`)
}
lines.push('')
lines.push('## Notes')
lines.push('')
lines.push('- Rules only resolve demonstrable naming, formatting, completeness or unit-notation variance; factual disagreements are preserved as unresolved conflicts.')
lines.push('- The openFDA NDC listing is treated as the primary structured listing identity field source; DailyMed SPL is the source for physical characteristics and label appearance metadata. Both original values are shown in record details.')
lines.push('- This audit is deterministic and can be re-run with `node scripts/audit-conflicts.mjs`.')
await fs.writeFile(path.join(ROOT, 'docs', 'CONFLICT-RESOLUTION.md'), lines.join('\n') + '\n', 'utf8')
console.log(JSON.stringify({ legacyTotal: legacy.countRecords, legacyResolved: count('resolved with explicit evidence rule'), legacyUnresolved: count('UNRESOLVED'), legacyNotReflagged: count('not re-flagged in current source join'), legacyMissing: count('not in current published snapshot'), fullUnresolved: allUnresolved.length, fullResolvedVariances: allResolved.length, unresolvedFields: tally(allUnresolved, 'field'), resolvedFields: tally(allResolved, 'field') }, null, 2))
