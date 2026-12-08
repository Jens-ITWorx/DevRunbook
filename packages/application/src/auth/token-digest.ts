import { createHmac, timingSafeEqual } from 'node:crypto'

const digestPrefix = 'hmac-sha256:v1:'

export class TokenDigester {
  constructor(private readonly pepper: Buffer) {
    if (pepper.byteLength < 32) {
      throw new Error('Token digest pepper must contain at least 32 bytes')
    }
  }

  digest(token: string): string {
    if (token.length < 16)
      throw new Error('Refusing to digest a low-entropy token')
    return `${digestPrefix}${createHmac('sha256', this.pepper).update(token, 'utf8').digest('hex')}`
  }

  matches(token: string, storedDigest: string): boolean {
    const candidate = Buffer.from(this.digest(token), 'utf8')
    const stored = Buffer.from(storedDigest, 'utf8')
    return (
      candidate.byteLength === stored.byteLength &&
      timingSafeEqual(candidate, stored)
    )
  }
}
