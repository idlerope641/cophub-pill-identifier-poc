import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { decodeIndex } from '../../site/codec.mjs'

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
export const DATA = path.join(ROOT, 'site', 'data')

export async function readJson(name) {
  return JSON.parse(await fs.readFile(path.join(DATA, name), 'utf8'))
}

export function recordsFrom(json) {
  if (Array.isArray(json)) return json
  if (json?.schema === 2) return decodeIndex(json)
  return json?.records ?? []
}

export async function loadPartition(name) {
  return recordsFrom(await readJson(name))
}
