// Merge normalized SPL cache shards produced by the bootstrap matrix workflow.
// Each shard artifact is a full cache snapshot copied from the same base commit plus
// its disjoint slice of fetched SET IDs. Labels with newer successful entries win;
// failures never overwrite a usable entry.
import fs from 'node:fs/promises'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const STATE = path.join(ROOT, 'pipeline', 'state')
const BASE = path.join(STATE, 'spl-cache.json.gz')
const SHARDS = path.join(STATE, 'shards')

const usable = (e) => !!(e && Array.isArray(e.products) && e.products.length > 0)
function decodeGz(buffer) { return JSON.parse(zlib.gunzipSync(buffer).toString('utf8')) }
async function writeAtomic(file, data) {
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  await fs.writeFile(tmp, data)
  await fs.rename(tmp, file)
}

let base
try { base = decodeGz(await fs.readFile(BASE)) } catch { base = { schema: 1, labels: {} } }
base.labels = base.labels || {}
let files = []
try { files = (await fs.readdir(SHARDS)).filter((f) => /^shard-\d+\.json\.gz$/.test(f)) } catch {}
if (!files.length) throw new Error('no shard artifacts found in pipeline/state/shards')
let added = 0, replaced = 0, skipped = 0
const shardCounts = {}
for (const file of files.sort()) {
  const shard = decodeGz(await fs.readFile(path.join(SHARDS, file)))
  let changed = 0
  for (const [sid, entry] of Object.entries(shard.labels || {})) {
    const cur = base.labels[sid]
    const candUsable = usable(entry)
    if (!cur) {
      if (candUsable || entry.failures) { base.labels[sid] = entry; added++; changed++ }
      continue
    }
    if (candUsable) {
      if (!usable(cur) || (entry.fetchedAt ?? 0) > (cur.fetchedAt ?? 0)) { base.labels[sid] = entry; replaced++; changed++ }
      continue
    }
    // Candidate is a failure entry: only keep it if base has no usable entry and it is newer.
    if (!usable(cur) && (entry.fetchedAt ?? 0) > (cur.fetchedAt ?? 0)) { base.labels[sid] = entry; replaced++; changed++ }
    else skipped++
  }
  shardCounts[file] = changed
}
base.updatedAt = new Date().toISOString()
await writeAtomic(BASE, zlib.gzipSync(Buffer.from(JSON.stringify(base)), { level: 6 }))
console.log(JSON.stringify({ shardFiles: files.length, labels: Object.keys(base.labels).length, added, replaced, skipped, shardCounts, baseBytes: (await fs.stat(BASE)).size }, null, 2))
