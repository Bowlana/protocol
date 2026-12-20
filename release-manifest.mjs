// Strict schema for the public proof repository. No private checkout required.
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

export const sha256 = value => createHash('sha256').update(value).digest('hex')
export const inventoryRoot = files => sha256(JSON.stringify(files))
const digestPattern = /^[a-f0-9]{64}$/
const chunk = /^\/_next\/static\/(?:[A-Za-z0-9_-]+\/)+[A-Za-z0-9_.-]+\.(?:[mc]?js|css|wasm)$/
const shape = (item, keys) => item && typeof item === 'object' &&
  !Array.isArray(item) && Object.keys(item).join(',') === keys

export function checkManifest(value) {
  const { schema, root, files } = value ?? {}
  if (!shape(value,'schema,files,root') || schema !== 1 || !Array.isArray(files) ||
      !files.length || files.length > 250 || typeof root !== 'string' || !digestPattern.test(root))
    throw new Error('Invalid manifest format')
  let previous = ''
  let total = 0
  for (const file of files) {
    const { path, sha256: digest, bytes } = file ?? {}
    if (!shape(file,'path,sha256,bytes') || typeof path !== 'string' ||
        path <= previous || path.length > 360 ||
        !(path === '/bowlana-sw.js' || chunk.test(path)) ||
        !Number.isSafeInteger(bytes) || bytes < 1 || bytes > 16*1024*1024 ||
        typeof digest !== 'string' || !digestPattern.test(digest))
      throw new Error('Invalid, duplicate, or unsorted asset record')
    previous = path
    total += bytes
  }
  if (total > 48*1024*1024 || !files.some(f=>f.path==='/bowlana-sw.js') ||
      !files.some(f=>f.path.startsWith('/_next/static/chunks/') && /\.js$/.test(f.path)) ||
      !files.some(f=>/\.css$/.test(f.path))) throw new Error('Incomplete or oversized asset set')
  if (root !== inventoryRoot(files)) throw new Error('Manifest root does not match the listed files')
  return value
}

export function parsePublished(raw) {
  if (typeof raw !== 'string' || raw.length > 160000) throw new Error('Invalid manifest size')
  const result = checkManifest(JSON.parse(raw))
  if (raw !== JSON.stringify(result)+'\n') throw new Error('Expected canonical single-line JSON and final newline')
  return result
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { root, files } = parsePublished(await readFile('verify-manifest.json','utf8'))
  console.log('Valid inventory format', files.length, 'files', root)
}
