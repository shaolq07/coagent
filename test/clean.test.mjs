import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clean } from '../backend/store.mjs'

test('redacts credentials with mixed-case schemes including after digits and underscores', () => {
  assert.equal(
    clean('HTTPS://user:pass@example.org 4Git://u:p@host _ssh://a:b@repo/path'),
    '[已隐藏]example.org 4[已隐藏]host _[已隐藏]repo/path',
  )
  assert.equal(
    clean('https://example.org/project https://user@example.org'),
    'https://example.org/project https://user@example.org',
  )
  assert.equal(
    clean('Bearer private-value\nsk-example123\napi_key: secret'),
    '[已隐藏]\n[已隐藏]\napi_key: [已隐藏]',
  )
})

test('long uninterrupted text is scrubbed promptly and redaction precedes truncation', () => {
  const letters = 'aB'.repeat(32768)
  const started = performance.now()
  const result = clean(letters)
  const elapsed = performance.now() - started
  assert.equal(result, letters.slice(0, 8000))
  // Allow ample headroom on CI. Retrying a scheme at every offset takes seconds.
  assert.ok(elapsed < 1500, 'Cleaning 64 KiB took ' + Math.round(elapsed) + ' ms')
  assert.equal(clean(letters + '://name:pass@host'), '[已隐藏]host')
  assert.equal(clean('https://name:' + letters + '@host'), '[已隐藏]host')
})
