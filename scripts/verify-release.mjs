// Inputs: a separately authenticated release manifest and a supported site.
// No cookies, credentials, wallet access, browser execution, or third-party requests.
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { checkManifest, parsePublished, sha256 } from './release-manifest.mjs'

const origins = new Set(['https://bowlana.xyz', 'https://bowlana.fun'])
const maxBytes = 16 * 1024 * 1024

async function download(get, url, limit) {
  const res = await get(url, {
    redirect: 'error', credentials: 'omit', cache: 'no-store',
    signal: AbortSignal.timeout(20000), headers: { 'cache-control': 'no-cache' }
  })
  if (res.status !== 200 || res.redirected || !res.body) throw new Error('Unusable response')
  const chunks = []
  let length = 0
  for await (const chunk of res.body) {
    length += chunk.length
    if (length > limit) throw new Error('Response too large')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, length)
}

export async function compareRelease(reference, origin, get = fetch) {
  const { root, files } = checkManifest(reference)
  if (!origins.has(origin)) throw new Error('Use https://bowlana.xyz or https://bowlana.fun')
  const failed = [], changed = []
  // Check that the host advertises this release, then independently fetch
  // every asset from the *reference* list even if that declaration is missing.
  try {
    const bytes = await download(get, origin + '/verify-manifest.json', 160000)
    const published = parsePublished(bytes.toString('utf8'))
    if (published.root !== root) changed.push('/verify-manifest.json')
  } catch { failed.push('/verify-manifest.json') }

  let next = 0, matched = 0
  async function worker() {
    while (next < files.length) {
      const file = files[next++]
      try {
        const bytes = await download(get, origin + file.path, maxBytes)
        if (bytes.length !== file.bytes || sha256(bytes) !== file.sha256) changed.push(file.path)
        else matched++
      } catch { failed.push(file.path) }
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker))
  const status = changed.length ? 'MISMATCH' : failed.length ? 'INCOMPLETE' : 'MATCH'
  return { status, origin, root, matched, expected: files.length, changed: changed.sort(), failed: failed.sort() }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [file, origin = 'https://bowlana.xyz', ...extra] = process.argv.slice(2)
  try {
    if (!file || extra.length) throw new Error('Usage: node scripts/verify-release.mjs RELEASE_MANIFEST [SITE_ORIGIN]')
    const reference = parsePublished(await readFile(file, 'utf8'))
    const report = await compareRelease(reference, origin)
    console.log(JSON.stringify({ checkedAt: new Date().toISOString(), scope: 'Listed static client files only', ...report }, null, 2))
    process.exitCode = { MATCH: 0, MISMATCH: 1, INCOMPLETE: 2 }[report.status]
  } catch (error) {
    console.error('INCOMPLETE', error.message)
    process.exitCode = 2
  }
}
