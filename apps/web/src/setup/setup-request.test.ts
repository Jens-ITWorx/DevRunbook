import { describe, expect, it } from 'vitest'

import { readSetupJson, SetupRequestTooLargeError } from './setup-request'

describe('readSetupJson', () => {
  it('parses a bounded JSON request', async () => {
    const request = new Request('http://127.0.0.1/api/v1/instance/setup', {
      method: 'POST',
      body: JSON.stringify({ instanceName: 'DevRunbook' }),
      headers: { 'content-type': 'application/json' },
    })

    await expect(readSetupJson(request)).resolves.toEqual({
      instanceName: 'DevRunbook',
    })
  })

  it('rejects an oversized declared content length before reading', async () => {
    const request = new Request('http://127.0.0.1/api/v1/instance/setup', {
      method: 'POST',
      body: '{}',
      headers: { 'content-length': '16385' },
    })

    await expect(readSetupJson(request)).rejects.toBeInstanceOf(
      SetupRequestTooLargeError,
    )
  })

  it('rejects an oversized streamed body without a content length', async () => {
    const request = new Request('http://127.0.0.1/api/v1/instance/setup', {
      method: 'POST',
      body: new Uint8Array(16 * 1024 + 1),
    })
    request.headers.delete('content-length')

    await expect(readSetupJson(request)).rejects.toBeInstanceOf(
      SetupRequestTooLargeError,
    )
  })
})
