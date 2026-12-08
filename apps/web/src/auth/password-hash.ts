import { randomBytes, scrypt as nodeScrypt, timingSafeEqual } from 'node:crypto'

const parameters = Object.freeze({ N: 16_384, r: 16, p: 1, dkLen: 64 })
const currentMarker = 'N=16384,r=16,p=1,dk=64'
const currentPrefix = `$devrunbook$scrypt$v1$${currentMarker}$`
const legacyPattern = /^[a-f0-9]{32}:[a-f0-9]{128}$/u

function derive(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    nodeScrypt(
      password.normalize('NFKC'),
      salt,
      parameters.dkLen,
      {
        N: parameters.N,
        r: parameters.r,
        p: parameters.p,
        maxmem: 128 * parameters.N * parameters.r * 2,
      },
      (error, key) => (error ? reject(error) : resolve(key)),
    )
  })
}

function equalHex(left: Buffer, rightHex: string): boolean {
  if (!/^[a-f0-9]+$/u.test(rightHex) || rightHex.length % 2 !== 0) {
    return false
  }
  const right = Buffer.from(rightHex, 'hex')
  return left.byteLength === right.byteLength && timingSafeEqual(left, right)
}

export async function hashDevRunbookPassword(
  password: string,
): Promise<string> {
  const salt = randomBytes(16).toString('hex')
  const key = await derive(password, salt)
  return `${currentPrefix}${salt}$${key.toString('hex')}`
}

export function passwordHashNeedsUpgrade(hash: string): boolean {
  return !hash.startsWith(currentPrefix)
}

export async function verifyDevRunbookPassword(input: {
  hash: string
  password: string
}): Promise<boolean> {
  if (input.hash.startsWith(currentPrefix)) {
    const encoded = input.hash.slice(currentPrefix.length).split('$')
    if (encoded.length !== 2) return false
    const [salt, key] = encoded
    if (!salt || !key || !/^[a-f0-9]{32}$/u.test(salt)) return false
    return equalHex(await derive(input.password, salt), key)
  }

  // Better Auth 1.6's unversioned default format is supported only so an
  // existing local operator can sign in once and be transparently upgraded.
  if (!legacyPattern.test(input.hash)) return false
  const [salt, key] = input.hash.split(':')
  return Boolean(
    salt && key && equalHex(await derive(input.password, salt), key),
  )
}
