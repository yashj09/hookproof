import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const data = fileURLToPath(new URL('../data/', import.meta.url))
export const cache = join(data, 'cache')

export async function readJson<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(path, 'utf8')) as T
}

export async function writeAtomic(path: string, contents: string | Uint8Array) {
  const temp = `${path}.${process.pid}.tmp`
  await writeFile(temp, contents)
  await rename(temp, path)
}

export async function writeJson(path: string, value: unknown) {
  await writeAtomic(path, JSON.stringify(value, null, 2) + '\n')
}

export async function ensureCache() {
  await mkdir(cache, { recursive: true })
}
