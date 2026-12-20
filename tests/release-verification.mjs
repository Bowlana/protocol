import assert from 'node:assert/strict'
import { checkManifest, inventoryRoot, parsePublished, sha256 } from '../scripts/release-manifest.mjs'
import { compareRelease } from '../scripts/verify-release.mjs'

const origin = 'https://bowlana.fun'
const manifest = '/verify-manifest.json'
const sw = '/bowlana-sw.js'
const css = '/_next/static/css/theme.css'
const fixture = new Map([
  ['/_next/static/chunks/ui.js','js'],
  [css,'css'],
  [sw,'sw']
])
const files = [...fixture].map(([path, body]) => ({path,sha256:sha256(body),bytes:body.length}))
const inventory = records => ({schema:1,files:records,root:inventoryRoot(records)})
const reference = inventory(files)
const encode = data => JSON.stringify(data)+'\n'
assert.deepEqual(parsePublished(encode(reference)), reference)
assert.throws(()=>parsePublished(encode(reference)+'\n'))
assert.throws(()=>parsePublished(encode({...reference,extra:true})))
assert.throws(()=>parsePublished(encode({...reference,root:'0'.repeat(64)})))
for (const path of ['//example.org/file.js','/api/profile.js','/_next/static/../wa.js',
  '/_next/static/chunks/path.js?query', '/_next/static/chunks/a.js#more']) {
  assert.throws(()=>checkManifest(inventory([{...files[0],path},...files.slice(1)])))
}
for (const list of [[],[...files,files[2]],[...files].reverse(),files.slice(1),files.slice(0,2),
  [{...files[0],extra:'bad'},...files.slice(1)]]) assert.throws(()=>checkManifest(inventory(list)))

fixture.set(manifest,encode(reference))
const seen=new Set()
const get=async (url, opts)=>{
  assert.equal(opts.redirect,'error')
  assert.equal(opts.credentials,'omit')
  assert.equal(new URL(url).origin,origin)
  const p=new URL(url).pathname
  seen.add(p)
  const body=fixture.get(p)
  if(body==='unavailable') throw new Error('inaccessible')
  return body ? new Response(body) : new Response('',{status:404})
}
const run=()=>compareRelease(reference,origin,get)
assert.equal((await run()).status,'MATCH')
assert.equal(seen.size,4)
fixture.set(sw,'xx')
assert.deepEqual((await run()).changed,[sw])
assert.equal((await run()).status,'MISMATCH')
fixture.set(sw,'sw')
fixture.set(css,'unavailable')
assert.equal((await run()).status,'INCOMPLETE')
fixture.set(css,'css')
fixture.set(manifest,encode(inventory([{...files[0],sha256:sha256('wrong')},...files.slice(1)])))
assert.deepEqual((await run()).changed,[manifest])
seen.clear()
fixture.delete(manifest)
assert.equal((await run()).status,'INCOMPLETE')
assert.equal(seen.size,4)
await assert.rejects(compareRelease(reference,'https://bowlana.fun.invalid',get))
seen.clear()
await assert.rejects(compareRelease(reference,'https://bowlana.xyz',get))
assert.equal(seen.size,0)
console.log('Publisher inventory checks passed. All responses came from local fixtures.')
