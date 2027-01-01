// Cloud-only population analysis for the CopHub Pill Identifier.
// Downloads the openFDA NDC full export into the CI runner temp directory,
// computes eligible solid oral product/set-id counts, and deletes the archive.
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { isSolidDosageForm } from './lib/pill-utils.mjs'

const TMP = path.join(os.tmpdir(), `pill-corpus-analysis-${process.pid}`)
const HUMAN = /^HUMAN (PRESCRIPTION DRUG|OTC DRUG)$/i

async function main() {
  await fs.mkdir(TMP, { recursive: true })
  const index = await (await fetch('https://api.fda.gov/download.json')).json()
  const ndc = index?.results?.drug?.ndc
  if (!ndc?.partitions?.length) throw new Error('openFDA NDC export partition not found')
  const files = []
  await Promise.all(ndc.partitions.map(async (p, i) => {
    const zip = path.join(TMP, `ndc-${i}.zip`)
    const res = await fetch(p.file)
    if (!res.ok) throw new Error(`download ${res.status}`)
    await fs.writeFile(zip, Buffer.from(await res.arrayBuffer()))
    execFileSync('unzip', ['-o', '-q', zip, '-d', path.join(TMP, `x-${i}`)])
    await fs.unlink(zip)
    for (const name of await fs.readdir(path.join(TMP, `x-${i}`))) files.push(path.join(TMP, `x-${i}`, name))
  }))
  const all = []
  for (const f of files) {
    const j = JSON.parse(await fs.readFile(f, 'utf8'))
    for (const r of j.results ?? []) all.push(r)
  }
  const forms = {}
  const types = {}
  for (const r of all) {
    forms[r.dosage_form ?? '(missing)'] = (forms[r.dosage_form ?? '(missing)'] ?? 0) + 1
    types[r.product_type ?? '(missing)'] = (types[r.product_type ?? '(missing)'] ?? 0) + 1
  }
  const today = new Date().toISOString().slice(0, 10).replace(/-/g, '')
  const human = all.filter((r) => HUMAN.test(r.product_type ?? ''))
  const finishedHuman = human.filter((r) => r.finished === true)
  const solid = finishedHuman.filter((r) => isSolidDosageForm(r.dosage_form))
  const spl = solid.filter((r) => (Array.isArray(r.openfda?.spl_set_id) ? r.openfda.spl_set_id[0] : r.openfda?.spl_set_id))
  const setids = new Set(spl.map((r) => (Array.isArray(r.openfda?.spl_set_id) ? r.openfda.spl_set_id[0] : r.openfda?.spl_set_id)))
  const endPast = solid.filter((r) => r.marketing_end_date && String(r.marketing_end_date) < today)
  const endFuture = solid.filter((r) => r.marketing_end_date && String(r.marketing_end_date) >= today)
  const noEnd = solid.filter((r) => !r.marketing_end_date)
  const byForm = {}
  for (const r of spl) byForm[r.dosage_form] = (byForm[r.dosage_form] ?? 0) + 1
  const byType = {}
  for (const r of spl) byType[r.product_type] = (byType[r.product_type] ?? 0) + 1
  const endByType = {}
  for (const r of endPast) endByType[r.product_type] = (endByType[r.product_type] ?? 0) + 1
  const noSpl = solid.filter((r) => !(Array.isArray(r.openfda?.spl_set_id) ? r.openfda.spl_set_id[0] : r.openfda?.spl_set_id))
  const routeCounts = {}
  for (const r of solid) for (const rt of (Array.isArray(r.route) ? r.route : [r.route]).filter(Boolean)) routeCounts[rt] = (routeCounts[rt] ?? 0) + 1
  const result = {
    exportDate: ndc.export_date,
    totalNdcRecords: all.length,
    productTypes: types,
    humanRecords: human.length,
    finishedHuman: finishedHuman.length,
    finishedHumanSolid: solid.length,
    finishedHumanSolidWithSplId: spl.length,
    uniqueSplSetIds: setids.size,
    solidWithoutSplId: noSpl.length,
    solidCurrentNoEnd: noEnd.length,
    solidEndDatePast: endPast.length,
    solidEndDateFuture: endFuture.length,
    solidEndPastByType: endByType,
    solidWithSplByForm: Object.fromEntries(Object.entries(byForm).sort((a, b) => b[1] - a[1])),
    solidWithSplByType: byType,
    routesForFinishedHumanSolid: Object.fromEntries(Object.entries(routeCounts).sort((a, b) => b[1] - a[1])),
    duplicateProductNdcs: solid.length - new Set(solid.map((r) => r.product_ndc)).size,
    uniqueProductNdcs: new Set(solid.map((r) => r.product_ndc)).size,
    sampleNoSpl: noSpl.slice(0, 5).map((r) => ({ ndc: r.product_ndc, form: r.dosage_form, type: r.product_type, brand: r.brand_name })),
  }
  console.log(JSON.stringify(result, null, 2))
  await fs.writeFile(path.join(process.cwd(), 'docs', 'corpus-population-analysis.json'), JSON.stringify(result, null, 2) + '\n')
}
try { await main() } finally { await fs.rm(TMP, { recursive: true, force: true }) }
