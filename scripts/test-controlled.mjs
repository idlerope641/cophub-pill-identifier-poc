// Unit/integration checks for independent federal (21 CFR 1308) and Kansas
// controlled-substance matching. Requires network access to official eCFR and
// Kansas Revisor sources.
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { fetchOfficialControlledSources, buildControlledSources, classifyControlled } from './lib/controlled.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
let pass = 0, fail = 0
const check = (name, ok, detail = '') => { if (ok) { pass++; console.log('PASS ' + name) } else { fail++; console.log('FAIL ' + name + (detail ? ' — ' + detail : '')) } }

const raw = await fetchOfficialControlledSources()
const sources = buildControlledSources(raw)
const fed = sources.federal.terms
const ks = sources.kansas.terms
check('federal schedule source parsed (21 CFR 1308.11-1308.15)', sources.meta.federalTermCount > 300 && sources.meta.federalSections.CII, JSON.stringify(sources.meta.federalSections))
check('Kansas schedule source parsed (K.S.A. 65-4105 through 65-4113)', sources.meta.kansasTermCount > 250 && sources.meta.kansasSections.CV, JSON.stringify(sources.meta.kansasSections))
check('federal core mappings (CII/CIII/CIV/CV)', fed.get('OXYCODONE')?.schedule === 'CII' && fed.get('BUPRENORPHINE')?.schedule === 'CIII' && fed.get('ALPRAZOLAM')?.schedule === 'CIV' && fed.get('PREGABALIN')?.schedule === 'CV')
check('Kansas core mappings match statute schedules', ks.get('OXYCODONE')?.schedule === 'CII' && ks.get('ALPRAZOLAM')?.schedule === 'CIV' && ks.get('PSEUDOEPHEDRINE')?.schedule === 'CV' && ks.get('EPHEDRINE')?.schedule === 'CV')
check('official alias rules: isomer/barbiturate (dextroamphetamine, eszopiclone, butalbital)', fed.get('DEXTROAMPHETAMINE')?.schedule === 'CII' && fed.get('ESZOPICLONE')?.schedule === 'CIV' && fed.get('BUTALBITAL')?.schedule === 'CIII')
const c1 = classifyControlled([{ name: 'OXYCODONE HYDROCHLORIDE', strength: '10 mg/1' }], { federal: sources.federal, kansas: sources.kansas })
check('salt-form ingredient matches base substance (oxycodone HCl -> CII)', c1.federal.schedule === 'CII' && c1.kansas.schedule === 'CII', JSON.stringify(c1))
const c2 = classifyControlled([{ name: 'PSEUDOEPHEDRINE HYDROCHLORIDE', strength: '30 mg/1' }, { name: 'ACETAMINOPHEN', strength: '500 mg/1' }], { federal: sources.federal, kansas: sources.kansas })
check('state-only precursor classification distinguished from federal (pseudoephedrine: federal none, Kansas CV)', c2.federal.schedule === null && c2.kansas.schedule === 'CV', JSON.stringify(c2))
const c3 = classifyControlled([{ name: 'CODEINE PHOSPHATE', strength: '30 mg/1' }, { name: 'ACETAMINOPHEN', strength: '300 mg/1' }], { federal: sources.federal, kansas: sources.kansas })
check('limited-quantity codeine combination rule resolves to CIII (not CII base)', c3.federal.schedule === 'CIII' && c3.kansas.schedule === 'CIII', JSON.stringify(c3))
const c4 = classifyControlled([{ name: 'DIPHENOXYLATE HYDROCHLORIDE', strength: '2.5 mg/1' }, { name: 'ATROPINE SULFATE', strength: '0.025 mg/1' }], { federal: sources.federal, kansas: sources.kansas })
check('diphenoxylate + atropine combination rule resolves to CV', c4.federal.schedule === 'CV' && c4.kansas.schedule === 'CV', JSON.stringify(c4))
const c5 = classifyControlled([{ name: 'DEXMETHYLPHENIDATE HYDROCHLORIDE', strength: '10 mg/1' }], { federal: sources.federal, kansas: sources.kansas })
check('dexmethylphenidate salt matches Schedule II isomer rule', c5.federal.schedule === 'CII' && c5.kansas.schedule === 'CII', JSON.stringify(c5))
const c6 = classifyControlled([{ name: 'LISDEXAMFETAMINE DIMESYLATE', strength: '60 mg/1' }], { federal: sources.federal, kansas: sources.kansas })
check('lisdexamfetamine dimesylate matches Schedule II', c6.federal.schedule === 'CII', JSON.stringify(c6))
const c7 = classifyControlled([{ name: 'ARMODAFINIL', strength: '150 mg/1' }], { federal: sources.federal, kansas: sources.kansas })
check('armodafinil matches modafinil Schedule IV isomer rule', c7.federal.schedule === 'CIV' && c7.kansas.schedule === 'CIV', JSON.stringify(c7))
const c8 = classifyControlled([{ name: 'BENZHYDROCODONE HYDROCHLORIDE', strength: '6.12 mg/1' }, { name: 'ACETAMINOPHEN', strength: '325 mg/1' }], { federal: sources.federal, kansas: sources.kansas })
check('benzhydrocodone opiate-derivative prodrug matches Schedule II', c8.federal.schedule === 'CII', JSON.stringify(c8))
const c9 = classifyControlled([{ name: 'DRONABINOL', strength: '5 mg/1' }], { federal: sources.federal, kansas: sources.kansas, dosageForm: 'CAPSULE, LIQUID FILLED' })
check('dronabinol capsule matches Schedule III formulation rule (not oral-solution CII)', c9.federal.schedule === 'CIII' && c9.kansas.schedule === 'CIII', JSON.stringify(c9))
const c10 = classifyControlled([{ name: 'TESTOSTERONE UNDECANOATE', strength: '158 mg/1' }], { federal: sources.federal, kansas: sources.kansas })
check('testosterone ester matches Schedule III anabolic steroid', c10.federal.schedule === 'CIII', JSON.stringify(c10))

try {
  const meta = JSON.parse(await fs.readFile(path.join(ROOT, 'site', 'data', 'meta.json'), 'utf8'))
  if (meta.mode === 'full-corpus-incremental') {
    check('published dataset contains independently verified federal + Kansas classifications', meta.coverage.federalScheduleVerified.count > 0 && meta.coverage.kansasScheduleVerified.count > 0, JSON.stringify({ fed: meta.coverage.federalScheduleVerified, ks: meta.coverage.kansasScheduleVerified }))
    check('published dataset reports labeler-reported vs verified federal agreement counts', meta.counts.federalLabelerAgreement && Object.keys(meta.counts.federalLabelerAgreement).length > 0, JSON.stringify(meta.counts.federalLabelerAgreement))
  }
} catch {}

console.log(`\nCONTROLLED-SUBSTANCE TESTS: ${pass} passed, ${fail} failed`)
process.exitCode = fail ? 1 : 0
