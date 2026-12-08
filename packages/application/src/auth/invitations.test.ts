import { describe, expect, it } from 'vitest'

import { TokenDigester } from './token-digest'
import {
  acceptInvitation,
  issueInvitation,
  type InvitationStore,
  type InvitationTransaction,
} from './invitations'

const token = 'invitation-token-with-sufficient-entropy'
const digester = new TokenDigester(Buffer.alloc(32, 7))

class FakeStore implements InvitationStore, InvitationTransaction {
  created: Parameters<InvitationTransaction['create']>[0] | undefined
  consumed: Parameters<InvitationTransaction['consume']>[0] | undefined

  isConsumable(tokenHash: string) {
    return Promise.resolve(tokenHash === digester.digest(token))
  }

  transaction<T>(work: (transaction: InvitationTransaction) => Promise<T>) {
    return work(this)
  }

  create(input: Parameters<InvitationTransaction['create']>[0]) {
    this.created = input
    return Promise.resolve({
      id: 'invite-1',
      email: input.email,
      expiresAt: input.expiresAt,
    })
  }

  consume(input: Parameters<InvitationTransaction['consume']>[0]) {
    this.consumed = input
    return Promise.resolve({ userId: 'user-1' })
  }
}

describe('invitations', () => {
  it('stores only a digest and returns the raw token in a URL fragment', async () => {
    const store = new FakeStore()
    const result = await issueInvitation(
      {
        store,
        digester,
        publicBaseUrl: 'https://runbook.example.test',
        now: () => new Date('2026-07-27T12:00:00.000Z'),
        generateToken: () => token,
      },
      {
        actorUserId: 'owner-1',
        email: 'USER@Example.test',
        instanceRole: 'user',
      },
    )

    expect(result.inviteUrl).toBe(
      `https://runbook.example.test/accept-invitation#token=${token}`,
    )
    expect(store.created?.tokenHash).toBe(digester.digest(token))
    expect(JSON.stringify(store.created)).not.toContain(token)
    expect(store.created?.email).toBe('user@example.test')
  })

  it('consumes the token digest with the supplied password hash', async () => {
    const store = new FakeStore()
    await expect(
      acceptInvitation(
        { store, digester, now: () => new Date('2026-07-27T12:00:00.000Z') },
        {
          rawToken: token,
          displayName: ' New User ',
          passwordHash: 'safe-hash',
        },
      ),
    ).resolves.toEqual({ userId: 'user-1' })
    expect(store.consumed).toMatchObject({
      tokenHash: digester.digest(token),
      displayName: 'New User',
      passwordHash: 'safe-hash',
    })
  })
})
