/// <reference types="jest" />
// auth-api:AUTH.E2.P5, mudança 4 (T1) — `GET /v1/access` com pool falso: os três perfis pelo vetor, a Setes × outra institution, o
// agrupamento e a ordem, o descarte, 401/401 SESSION_REVOKED/503 SESSION_UNAVAILABLE (nunca lista vazia).
import fs from 'fs'
import path from 'path'
import request from 'supertest'

const query = jest.fn()
jest.mock('../db/connection', () => ({ __esModule: true, default: { query: (...a: unknown[]) => query(...a), getConnection: jest.fn(), end: jest.fn() } }))
const live = jest.fn()
jest.mock('../access/session', () => ({ ...jest.requireActual('../access/session'), liveSession: (...a: unknown[]) => live(...a) }))

import { createApp } from '../app'
import { testToken } from '../test-setup/test-token'
import { accessVector } from '../verdict/vector'
import { groupAccessRows } from '../verdict/verdict'

const app = createApp({ pool: { query: jest.fn().mockResolvedValue([[]]) } as any })
const V = accessVector()
const get = (session: any) => request(app).get('/v1/access')
  .set('Authorization', `Bearer ${testToken({ institutionId: session.institutionId, userId: session.userId, schemaName: session.schemaName })}`)

beforeEach(() => { query.mockReset(); live.mockReset() })

describe('mudança 4 — GET /v1/access', () => {
  it.each(V.cases.map(c => [c.name, c] as const))('%s: a resposta é a do vetor; UMA leitura da vw_user_access do schema da sessão', async (_n, c) => {
    live.mockResolvedValue(c.session)
    query.mockResolvedValue([c.rows, []])
    const res = await get(c.session)
    expect(res.status).toBe(200)
    expect(res.headers['cache-control']).toBe('no-store')
    expect(res.body).toEqual(c.response)
    expect(query).toHaveBeenCalledTimes(1)
    const [sql, params] = query.mock.calls[0]
    expect(sql.replace(/\s+/g, ' ')).toBe(`SELECT tb_interface_id, interface_key, privilege FROM \`${c.session.schemaName}\`.vw_user_access WHERE tb_user_id = ? AND tb_institution_id = ?`)
    expect(params).toEqual([c.session.userId, c.session.institutionId])
  })

  it('o vetor do disco é o regerado (`npm run contract:access`)', () => {
    const disk = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'contract', 'access-vector.json'), 'utf8'))
    expect(disk).toEqual(JSON.parse(JSON.stringify(V)))
  })

  it('"super" fora da Setes não é super (o perfil vivo manda, a institution confere)', async () => {
    live.mockResolvedValue({ institutionId: 7, userId: 5, schemaName: 'setes_acme', profile: 'super', vendor: false })
    query.mockResolvedValue([[], []])
    const res = await get({ institutionId: 7, userId: 5, schemaName: 'setes_acme' })
    expect(res.body).toMatchObject({ profile: 'super', isSuper: false, isAdmin: false, interfaces: [] })
  })

  it('agrupa por chave (ordem alfabética), verbos pela ordem dos ids; descarta vocabulário, espaço, forma e id ruim; sem duplicar', () => {
    expect(groupAccessRows([
      { tb_interface_id: 2, interface_key: 'b-x', privilege: 'EXCLUIR' }, { tb_interface_id: 1, interface_key: 'a', privilege: 'VISUALIZAR' },
      { tb_interface_id: 2, interface_key: 'b-x', privilege: 'INSERIR' }, { tb_interface_id: 2, interface_key: 'b-x', privilege: 'INSERIR' },
      { tb_interface_id: 3, interface_key: 'c', privilege: 'inserir' }, { tb_interface_id: 4, interface_key: 'd_e', privilege: 'INSERIR' },
      { tb_interface_id: 0, interface_key: 'e', privilege: 'INSERIR' }, { tb_interface_id: '5', interface_key: 'f', privilege: 'CONSULTAR' },
      { tb_interface_id: 9, interface_key: 'a', privilege: 'INSERIR' },
    ])).toEqual([
      { interfaceId: 1, interfaceKey: 'a', privileges: ['VISUALIZAR'] },
      { interfaceId: 2, interfaceKey: 'b-x', privileges: ['INSERIR', 'EXCLUIR'] },
      { interfaceId: 5, interfaceKey: 'f', privileges: ['CONSULTAR'] },
    ])
  })

  it('sem token → 401; sessão revogada → 401 SESSION_REVOKED (sem ler a view)', async () => {
    expect((await request(app).get('/v1/access')).status).toBe(401)
    live.mockResolvedValue(null)
    const res = await get({ institutionId: 7, userId: 40, schemaName: 'setes_acme' })
    expect([res.status, res.body.code]).toEqual([401, 'SESSION_REVOKED'])
    expect(query).not.toHaveBeenCalled()
  })

  it('banco fora na leitura do veredito → 503 SESSION_UNAVAILABLE, nunca lista vazia', async () => {
    live.mockResolvedValue(V.cases[2].session)
    query.mockRejectedValue(Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }))
    const res = await get(V.cases[2].session)
    expect([res.status, res.body.code]).toEqual([503, 'SESSION_UNAVAILABLE'])
    expect(res.body.interfaces).toBeUndefined()
  })
})
