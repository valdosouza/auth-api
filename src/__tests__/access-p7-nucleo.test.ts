/// <reference types="jest" />
// auth-api:AUTH.E2.P7.T11 (D-AU46), mudança 3 da ficha (`projetos/auth-api/SUBJECT/AUTH/ficha-auth-e2-p7-gates-passeio-publicacao.md` §6):
// as provas que saíram do núcleo com a peça `access` (fiscal-api 8.0.0) voltam à suíte da `auth-api/access` antes da publicação da A2.
// Aqui as que rodam com dublê do banco — fontes no fiscal-api v7.0.0: `adversarial-a1-delta-gate.test.ts:60-66` (o perfil fora do domínio)
// e `:83-95` (a chave fora da forma nas três leituras por chave, em menos de 500 ms) e `deploy-e1-p4.test.ts:110` (o `institutionId`
// do `licensedKeys`). O canário da `vw_user_reach` está na cerca (`src/fence/license-canary.fence.test.ts`) e a leitura viva da
// `vw_user_link` com o GRANT real no `grants.live.test.ts`.
import { sessionOf, liveIdentity, accessVerdict, reachableKeys, grantedKeys, licensedKeys } from '../access/access'
import { HttpError } from '../http/errors'

const WHO = { userId: 9, institutionId: 7, schemaName: 'setes_acme' }
const IAT = 1_765_000_000

/** O banco que responde [rows] a toda pergunta e conta as idas. */
function dbAnswering(rows: unknown[]) {
  return { query: jest.fn(async () => [rows, []]) }
}

describe('o perfil da sessão viva fora do domínio → sem sessão e 401 SESSION_REVOKED (falha fechada)', () => {
  for (const profile of ['admin ', 'Admin', null]) {
    it(`perfil ${JSON.stringify(profile)}`, async () => {
      const q = dbAnswering([{ profile, vendor: 'N' }])
      expect(await sessionOf(q as any, WHO, IAT)).toBeNull()
      const err = await liveIdentity(q as any, { ...WHO, role: 'admin' }, IAT).then(() => null, e => e)
      expect(err).toBeInstanceOf(HttpError)
      expect([err.statusCode, err.code]).toEqual([401, 'SESSION_REVOKED'])
      expect(q.query).toHaveBeenCalledTimes(2)              // uma leitura da sessão por chamada — o perfil é julgado depois dela
    })
  }

  it('o perfil do domínio passa (controle: o dublê responde como a view)', async () => {
    const q = dbAnswering([{ profile: 'admin', vendor: 'N' }])
    expect(await sessionOf(q as any, WHO, IAT)).toMatchObject({ profile: 'admin', vendor: false })
  })
})

describe('a chave fora da forma canônica nunca vai ao banco — as três leituras por chave julgam igual', () => {
  const BAD: unknown[] = ['orders\n', 'orders\r\n', 'ordérs', 'ｏｒｄｅｒｓ', 'orders\u00a0', 'orders\u200b', '\u0000orders', null, undefined, 42,
    { toString: () => 'orders' }, ['orders'], 'a' + '-a'.repeat(20000) + '!']

  it('as 13 chaves → not-contracted / [] / [], nenhuma ida ao banco, em menos de 500 ms', async () => {
    expect(BAD).toHaveLength(13)
    const q = dbAnswering([{ 1: 1, k: 'orders' }])
    const t0 = Date.now()
    for (const k of BAD) {
      expect(await accessVerdict(q as any, WHO, [k as any], 'FATURAR')).toBe('not-contracted')
      expect(await reachableKeys(q as any, WHO, [k as any])).toEqual([])
      expect(await grantedKeys(q as any, WHO, [k as any], 'FATURAR')).toEqual([])
    }
    expect(Date.now() - t0).toBeLessThan(500)               // a forma não tem retrocesso catastrófico
    expect(q.query).not.toHaveBeenCalled()
  })

  it('a chave na forma vai ao banco (controle)', async () => {
    const q = dbAnswering([{ k: 'orders' }])
    expect(await reachableKeys(q as any, WHO, ['orders'])).toEqual(['orders'])
    expect(q.query).toHaveBeenCalledTimes(1)
  })
})

describe('licensedKeys: o institutionId que não é inteiro seguro positivo é recusado antes do banco', () => {
  for (const id of [NaN, Number.MAX_SAFE_INTEGER + 1, null]) {
    it(`institutionId ${String(id)}`, async () => {
      const q = dbAnswering([{ k: 'orders' }])
      await expect(licensedKeys(q as any, { institutionId: id as any, schemaName: 'setes_acme' }, ['orders']))
        .rejects.toThrow(/institutionId inválido/)
      expect(q.query).not.toHaveBeenCalled()
    })
  }

  it('o inteiro seguro vai ao banco (controle)', async () => {
    const q = dbAnswering([{ k: 'orders' }])
    expect(await licensedKeys(q as any, { institutionId: Number.MAX_SAFE_INTEGER, schemaName: 'setes_acme' }, ['orders'])).toEqual(['orders'])
    expect(q.query).toHaveBeenCalledTimes(1)
  })
})
