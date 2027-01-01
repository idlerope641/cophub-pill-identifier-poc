import fs from 'fs';
import crypto from 'node:crypto';
import { loadPartition, readJson } from './lib/load-data.mjs';
import { createPillSearch, normalizeImprint } from '../site/search.mjs';
import { normalizeImprint as uNorm } from './lib/pill-utils.mjs';

const meta = await readJson('meta.json');
const all = [...await loadPartition('current.json'), ...await loadPartition('historical.json')];
const engine = createPillSearch(all);
const compact = (r) => uNorm(r.imprint ?? '').compact;
const counts = new Map();
for (const r of all) { const c = compact(r); if (c) counts.set(c, (counts.get(c) ?? 0) + 1); }
const hash = (s) => crypto.createHash('sha256').update(s).digest('hex');
function uniq() {
  return all.filter((r) => r.imprint && !/[;|/]/.test(r.imprint) && compact(r).length >= 6 && compact(r).length <= 12 && counts.get(compact(r)) === 1 && r.federalSchedule && r.kansasSchedule && r.federalLabelerAgreement === 'agree')
    .sort((a, b) => hash(a.id).localeCompare(hash(b.id)))[0];
}
const controlled = uniq();
if (!controlled) throw new Error('no controlled exact fixture');
const exact = controlled;
const ksPool = all.filter((r) => r.imprint && !/[;|/]/.test(r.imprint) && compact(r).length >= 4 && counts.get(compact(r)) === 1 && r.kansasSchedule && !r.federalSchedule && !r.deaSchedule && r.kansasScheduleStatus === 'verified_match').sort((a, b) => hash(a.id).localeCompare(hash(b.id)));
const kansasOnly = ksPool[0] ? { imprint: ksPool[0].imprint, id: ksPool[0].id, brand: ksPool[0].brandName, kansasSchedule: ksPool[0].kansasSchedule, basis: ksPool[0].kansasScheduleBasis } : null;
let ambiguous = null;
for (const [c, n] of [...counts.entries()].filter(([, n]) => n >= 2 && n <= 20).sort((a, b) => hash(a[0]).localeCompare(hash(b[0])))) {
  const rec = all.find((r) => compact(r) === c && r.imprint);
  if (!rec) continue;
  const out = engine.search({ imprint1: rec.imprint, pageSize: 50 });
  if (out.exactCount >= 2 && out.exactCount <= 20) { ambiguous = { imprint: rec.imprint, exactCount: out.exactCount, total: out.total, topNdc: out.results[0]?.record.productNdc }; break; }
}
let partial = null;
for (const r of all.filter((r) => r.imprint && !/[;|/]/.test(r.imprint) && compact(r).length >= 7 && counts.get(compact(r)) === 1).sort((a, b) => hash(a.id).localeCompare(hash(b.id)))) {
  const c = compact(r); const q = c.slice(0, 4);
  const out = engine.search({ imprint1: q, pageSize: 50 });
  if (out.exactCount === 0 && out.approximateCount > 0 && out.results.some((x) => x.matchType === 'approximate' && x.record.id === r.id)) { partial = { query: q, id: r.id, imprint: r.imprint, total: out.total, approximateCount: out.approximateCount }; break; }
}
const incompletePool = all.filter((r) => !r.imprint && (r.brandName || r.genericName)).sort((a, b) => hash(a.id).localeCompare(hash(b.id)));
let incomplete = null;
for (const r of incompletePool) {
  const q = r.brandName || r.genericName;
  if (q.length < 4) continue;
  const out = engine.search({ name: q, pageSize: 50 });
  if (out.total > 0 && out.exactCount === 0 && out.approximateCount === 0) { incomplete = { name: q, id: r.id, brand: r.brandName, total: out.total }; break; }
}
let filter = null;
for (const [color, shape] of [['WHITE', 'ROUND'], ['WHITE', 'OVAL'], ['YELLOW', 'ROUND'], ['BLUE', 'ROUND'], ['PINK', 'ROUND'], ['WHITE', 'OBLONG'], ['WHITE', 'CAPSULE'], ['ORANGE', 'ROUND']]) {
  const out = engine.search({ schedule: 'CIV', color, shape, pageSize: 8 });
  if (out.total > 0) { filter = { color, shape, total: out.total, top: out.results[0]?.record.brandName }; break; }
}
const paginationPool = ['acetaminophen', 'ibuprofen', 'metformin', 'omeprazole', 'lisinopril', 'amlodipine', 'gabapentin', 'sertraline'];
let pagination = null;
for (const name of paginationPool) {
  const out = engine.search({ name, pageSize: 8 });
  if (out.total > 8) { pagination = { name, total: out.total }; break; }
}
const fx = {
  meta: { generatedAt: meta.generatedAt, mode: meta.mode, counts: meta.counts, sizes: meta.sizes, population: meta.population, coverage: meta.coverage },
  exact: { imprint: exact.imprint, id: exact.id, brand: exact.brandName, labeler: exact.labelerName },
  controlled: { imprint: controlled.imprint, id: controlled.id, brand: controlled.brandName, federal: controlled.federalSchedule, labeler: controlled.deaSchedule, kansas: controlled.kansasSchedule, basis: controlled.federalScheduleBasis },
  kansasOnly,
  ambiguous,
  partial,
  missing: { query: 'QXZ9QXZ8Z' },
  incomplete,
  filter,
  pagination,
};
if (!ambiguous || !partial || !incomplete || !filter || !pagination) throw new Error('fixture generation incomplete: ' + JSON.stringify({ ambiguous: !!ambiguous, partial: !!partial, incomplete: !!incomplete, filter: !!filter, pagination: !!pagination }));
fs.writeFileSync(process.env.PILL_FIXTURES || 'C:/Users/dboll/AppData/Local/Temp/opencode/selftest/pill-poc-full-fixtures.json', JSON.stringify(fx, null, 2) + '\n');
console.log(JSON.stringify(fx, null, 2));

