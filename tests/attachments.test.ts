import test from 'node:test'
import assert from 'node:assert/strict'
import { extractAttachment, validateAttachments } from '../src/attachments.ts'

const MAX_TOTAL_BYTES = 8 * 1024 * 1024

function makeFile(name: string, content: Uint8Array | string, type: string): File {
  const data = typeof content === 'string' ? [content] : [new Uint8Array(content)]
  return new File(data, name, { type })
}

async function withFakeFetch<T>(
  handler: typeof fetch,
  run: () => Promise<T>,
): Promise<T> {
  const original = globalThis.fetch
  globalThis.fetch = handler
  try {
    return await run()
  } finally {
    globalThis.fetch = original
  }
}

test('validateAttachments accepts empty array and up to 3 supported files within 8 MB', () => {
  assert.equal(validateAttachments([]), '')
  assert.equal(
    validateAttachments([
      makeFile('a.png', 'png', 'image/png'),
      makeFile('b.jpg', 'jpg', 'image/jpeg'),
      makeFile('c.pdf', 'pdf', 'application/pdf'),
    ]),
    '',
  )
  assert.equal(
    validateAttachments([makeFile('d.webp', 'webp', 'image/webp')]),
    '',
  )
  assert.equal(
    validateAttachments([makeFile('exact.pdf', new Uint8Array(MAX_TOTAL_BYTES), 'application/pdf')]),
    '',
  )
})

test('validateAttachments enforces max count, total size, and nonempty files', () => {
  const fourFiles = [1, 2, 3, 4].map((n) => makeFile(`${n}.png`, 'x', 'image/png'))
  assert.match(validateAttachments(fourFiles), /up to 3/i)

  const oversized = [
    makeFile('a.pdf', new Uint8Array(MAX_TOTAL_BYTES), 'application/pdf'),
    makeFile('b.png', '1', 'image/png'),
  ]
  assert.match(validateAttachments(oversized), /8 MB/i)

  assert.match(validateAttachments([makeFile('empty.png', '', 'image/png')]), /empty/i)
})

test('validateAttachments uses extension fallback only when MIME type is blank', () => {
  assert.equal(validateAttachments([makeFile('scan.PNG', 'x', '')]), '')
  assert.equal(validateAttachments([makeFile('photo.jpg', 'x', '')]), '')
  assert.equal(validateAttachments([makeFile('photo.JPEG', 'x', '   ')]), '')
  assert.equal(validateAttachments([makeFile('pic.webp', 'x', '')]), '')
  assert.equal(validateAttachments([makeFile('spec.pdf', 'x', '')]), '')

  assert.match(validateAttachments([makeFile('notes.txt', 'x', '')]), /PNG, JPEG, WebP, and PDF/i)
  assert.match(validateAttachments([makeFile('noext', 'x', '')]), /PNG, JPEG, WebP, and PDF/i)
  assert.match(validateAttachments([makeFile('spoof.png', 'x', 'text/plain')]), /PNG, JPEG, WebP, and PDF/i)
  assert.match(validateAttachments([makeFile('vector.svg', 'x', 'image/svg+xml')]), /PNG, JPEG, WebP, and PDF/i)
})

test('extractAttachment posts raw binary with Content-Type, optional Bearer token, cache no-store, and redirect error', async () => {
  const calls: Array<{ input: Parameters<typeof fetch>[0]; init?: RequestInit }> = []
  const file = makeFile('spec.PDF', 'pdf-bytes', '')
  const controller = new AbortController()

  const text = await withFakeFetch(
    async (input, init) => {
      calls.push({ input, init })
      return new Response(JSON.stringify({ text: '  Extracted requirement text  ' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    },
    () => extractAttachment(file, controller.signal, 'secret-token'),
  )

  assert.equal(text, 'Extracted requirement text')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].input, '/api/v1/analysis/extract')
  assert.equal(calls[0].init?.method, 'POST')
  assert.equal(calls[0].init?.body, file)
  assert.equal(calls[0].init?.signal, controller.signal)
  assert.equal(calls[0].init?.cache, 'no-store')
  assert.equal(calls[0].init?.redirect, 'error')
  assert.deepEqual(calls[0].init?.headers, {
    'Content-Type': 'application/pdf',
    Authorization: 'Bearer secret-token',
  })

  await withFakeFetch(
    async (input, init) => {
      calls.push({ input, init })
      return new Response(JSON.stringify({ text: 'No auth header' }), { status: 200 })
    },
    () => extractAttachment(makeFile('a.png', 'png', 'image/png'), controller.signal),
  )

  assert.deepEqual(calls[1].init?.headers, {
    'Content-Type': 'image/png',
  })
})

test('extractAttachment throws safe user-friendly errors for error status codes without leaking details', async () => {
  const cases: Array<[number, RegExp]> = [
    [401, /sign in/i],
    [413, /too large/i],
    [415, /unsupported/i],
    [422, /readable text/i],
    [502, /temporarily unavailable/i],
    [503, /temporarily unavailable/i],
    [504, /temporarily unavailable/i],
    [500, /could not extract/i],
  ]

  for (const [status, pattern] of cases) {
    await withFakeFetch(
      async () => new Response('INTERNAL_SECRET_STACK_TRACE', { status }),
      async () => {
        await assert.rejects(
          () => extractAttachment(makeFile('a.png', 'png', 'image/png'), new AbortController().signal),
          (error: unknown) => {
            assert.ok(error instanceof Error)
            assert.match(error.message, pattern)
            assert.ok(!error.message.includes('INTERNAL_SECRET_STACK_TRACE'))
            return true
          },
        )
      },
    )
  }
})

test('extractAttachment rejects malformed payloads, blank text, oversized text, and network errors safely', async () => {
  const file = makeFile('a.png', 'png', 'image/png')
  const signal = new AbortController().signal

  const invalidResponses = [
    () => new Response('not json', { status: 200 }),
    () => new Response(JSON.stringify(null), { status: 200 }),
    () => new Response(JSON.stringify([]), { status: 200 }),
    () => new Response(JSON.stringify({}), { status: 200 }),
    () => new Response(JSON.stringify({ text: 'ok', extra: true }), { status: 200 }),
    () => new Response(JSON.stringify({ text: 123 }), { status: 200 }),
    () => new Response(JSON.stringify({ text: '   ' }), { status: 200 }),
    () => new Response(JSON.stringify({ text: 'a'.repeat(500001) }), { status: 200 }),
  ]

  for (const makeResponse of invalidResponses) {
    await withFakeFetch(
      async () => makeResponse(),
      async () => {
        await assert.rejects(
          () => extractAttachment(file, signal),
          (error: unknown) => {
            assert.ok(error instanceof Error)
            assert.match(error.message, /invalid response|could not read/i)
            return true
          },
        )
      },
    )
  }

  await withFakeFetch(
    async () => {
      throw new TypeError('socket hang up internal-host:9999')
    },
    async () => {
      await assert.rejects(
        () => extractAttachment(file, signal),
        (error: unknown) => {
          assert.ok(error instanceof Error)
          assert.match(error.message, /could not reach/i)
          assert.ok(!error.message.includes('internal-host'))
          return true
        },
      )
    },
  )
})

test('extractAttachment validates file before calling fetch', async () => {
  let called = false
  await withFakeFetch(
    async () => {
      called = true
      return new Response(JSON.stringify({ text: 'ok' }), { status: 200 })
    },
    async () => {
      await assert.rejects(
        () => extractAttachment(makeFile('empty.pdf', '', 'application/pdf'), new AbortController().signal),
        /empty/i,
      )
    },
  )
  assert.equal(called, false)
})
