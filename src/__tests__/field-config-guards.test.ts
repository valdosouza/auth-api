/// <reference types="jest" />
// auth-api:AUTH.E2.P4, mudança 5 da ficha:
//   - o adaptador do motor é FINO sobre `auth-api/fields` (porto do bloco T1 de `setes-api src/__tests__/campo-e10-p1-field-config.test.ts`
//     @ aa94dc0): importa a regra da peça, não guarda cópia; o salvar com campo obrigatório vazio → 400 REQUIRED_FIELDS; na `users` (D-CF6)
//     só `email`, `password` e `active` são conferidos pela auth-api;
//   - os guardas: super, admin e a porta delegada (delegado sem o par → 403); o handler global responde o HttpError no envelope da casa.
jest.mock('../field-config/field-config.repository')

import fs from 'fs'
import path from 'path'
import express from 'express'
import request from 'supertest'
import * as repo from '../field-config/field-config.repository'
import { assertClientRequired, clearFieldConfigCache, fieldNameToCamel } from '../field-config'
import * as fields from '../fields'
import { superGuard, adminGuard, delegatedSuperGuard, isSuper, isAdmin } from '../http/guards'
import { createApp } from '../app'
import { HttpError, ErrorCodes } from '../http/errors'

const m = (f: unknown) => f as jest.Mock
const inst = { institutionId: 7, schemaName: 'setes_acme' }
const USERS_CATALOG = [
  { fieldName: 'id', tableName: 'tb_user', kind: 'Integer', required: 'S' },
  { fieldName: 'name_company', tableName: 'tb_entity', kind: 'String', required: 'S' },
  { fieldName: 'nick_trade', tableName: 'tb_entity', kind: 'String', required: 'S' },
  { fieldName: 'email', tableName: 'tb_mailing', kind: 'String', required: 'S' },
  { fieldName: 'password', tableName: 'tb_user', kind: 'String', required: 'N' },
  { fieldName: 'active', tableName: 'tb_user', kind: 'Boolean', required: 'N' },
]
/** A parte da `users` que a auth-api recebe (D-CF6). */
const AUTH_USERS_FIELDS = ['email', 'password', 'active']

beforeEach(() => {
  jest.clearAllMocks()
  clearFieldConfigCache()
})

describe('o adaptador é fino sobre `auth-api/fields`', () => {
  it('(a) o fonte importa a regra da peça e não guarda cópia dela', () => {
    const src = ['field-config.service.ts', 'field-config.repository.ts', 'index.ts']
      .map(f => fs.readFileSync(path.join(__dirname, '..', 'field-config', f), 'utf8')).join('\n')
    expect(src).toMatch(/from '\.\.\/fields'/)
    expect(src).not.toMatch(/from '[^']*fiscal-api/)
    expect(src).not.toMatch(/function (resolveFields|missingClientRequired|fieldNameToCamel)\b/)
    expect(fieldNameToCamel).toBe(fields.fieldNameToCamel)
  })

  it('(b) o salvar com o campo apertado vazio → 400 REQUIRED_FIELDS no camelCase, com a mensagem comum', async () => {
    m(repo.findInterfaceIdByKey).mockResolvedValue(3)
    m(repo.listCatalogFields).mockResolvedValue([{ fieldName: 'group_default', tableName: 'tb_interface', kind: 'String', required: 'N' }])
    m(repo.listFieldConfig).mockResolvedValue([{ fieldName: 'group_default', fieldCaption: null, required: 'S', mask: null }])
    const err = await assertClientRequired(inst, 'interfaces', { groupDefault: '  ' }).catch(e => e)
    expect(err).toBeInstanceOf(HttpError)
    expect([err.statusCode, err.code, err.fields]).toEqual([400, ErrorCodes.REQUIRED_FIELDS,
      [{ field: 'groupDefault', message: fields.CLIENT_REQUIRED_MESSAGE }]])
    await expect(assertClientRequired(inst, 'interfaces', { groupDefault: 'Cadastros' })).resolves.toBeUndefined()
  })

  it('(c) D-CF6 na `users`: a auth-api confere só `email`, `password` e `active`; os nomes são do setes-api', async () => {
    m(repo.findInterfaceIdByKey).mockResolvedValue(8)
    m(repo.listCatalogFields).mockResolvedValue(USERS_CATALOG)
    m(repo.listFieldConfig).mockResolvedValue(USERS_CATALOG.map(c => ({ fieldName: c.fieldName, fieldCaption: null, required: 'S', mask: null })))
    // nome e apelido vazios NÃO recusam na auth-api (são do setes-api); a senha e o "ativo" apertados e vazios, sim
    const err = await assertClientRequired(inst, 'users', { email: 'a@b.c' }, {}, AUTH_USERS_FIELDS).catch(e => e)
    expect(err.fields.map((f: { field: string }) => f.field)).toEqual(['password', 'active'])
    await expect(assertClientRequired(inst, 'users', { email: 'a@b.c', password: 'x', active: 'S' }, {}, AUTH_USERS_FIELDS)).resolves.toBeUndefined()
  })

  it('(d) tela sem catálogo: nada a conferir, e o catálogo nem é lido', async () => {
    m(repo.findInterfaceIdByKey).mockResolvedValue(null)
    await expect(assertClientRequired(inst, 'privileges', {})).resolves.toBeUndefined()
    expect(repo.listCatalogFields).not.toHaveBeenCalled()
  })
})

/** Um app mínimo com a sessão injetada e o handler global da casa. */
function appWith(session: Record<string, unknown> | null, guard: express.RequestHandler) {
  const app = express()
  app.use((req, _res, next) => { if (session) (req as any).institution = session; next() })
  app.get('/x', guard, (_req, res) => { res.json({ ok: true }) })
  app.put('/x', guard, (_req, res) => { res.json({ ok: true }) })
  return app
}
const SUPER = { institutionId: 1, userId: 1, schemaName: 'setes_setes', profile: 'super', vendor: true }
const SETES_ADMIN = { ...SUPER, userId: 2, profile: 'admin' }
const SETES_USER = { ...SUPER, userId: 3, profile: 'user' }
const CLIENT_ADMIN = { institutionId: 7, userId: 4, schemaName: 'setes_acme', profile: 'admin', vendor: false }
const CLIENT_SUPER = { ...CLIENT_ADMIN, profile: 'super' }

describe('guardas', () => {
  it('super só no vínculo com a Setes; admin = super ou perfil admin', () => {
    expect([isSuper(SUPER as any), isSuper(CLIENT_SUPER as any), isSuper(SETES_ADMIN as any)]).toEqual([true, false, false])
    expect([isAdmin(SUPER as any), isAdmin(CLIENT_ADMIN as any), isAdmin(SETES_USER as any), isAdmin(undefined)]).toEqual([true, true, false, false])
  })

  it('superGuard: 403 a quem não é super (inclusive o "super" de outro cliente)', async () => {
    expect((await request(appWith(SUPER, superGuard)).get('/x')).status).toBe(200)
    for (const s of [CLIENT_SUPER, SETES_ADMIN, CLIENT_ADMIN]) {
      const r = await request(appWith(s, superGuard)).get('/x')
      expect([r.status, r.body.code]).toEqual([403, 'FORBIDDEN'])
    }
  })

  it('adminGuard: admin de qualquer cliente e o super passam; usuário comum 403', async () => {
    for (const s of [SUPER, CLIENT_ADMIN]) expect((await request(appWith(s, adminGuard)).get('/x')).status).toBe(200)
    expect((await request(appWith(SETES_USER, adminGuard)).get('/x')).status).toBe(403)
  })

  it('porta delegada: o super passa sem ler a view; o delegado SEM o par → 403; COM o par → passa; outro cliente nunca', async () => {
    const q = { query: jest.fn() }
    expect((await request(appWith(SUPER, delegatedSuperGuard('institution-interfaces', q as any))).put('/x')).status).toBe(200)
    expect(q.query).not.toHaveBeenCalled()

    q.query.mockResolvedValue([[], []])
    const denied = await request(appWith(SETES_ADMIN, delegatedSuperGuard('institution-interfaces', q as any))).put('/x')
    expect([denied.status, denied.body.code]).toEqual([403, 'FORBIDDEN'])
    expect(q.query.mock.calls[0][0]).toMatch(/`setes_setes`\.vw_user_access/)
    expect(q.query.mock.calls[0][1]).toEqual([2, 1, 'institution-interfaces', 'ALTERAR'])

    q.query.mockResolvedValue([[{ 1: 1 }], []])
    expect((await request(appWith(SETES_USER, delegatedSuperGuard('institution-interfaces', q as any))).get('/x')).status).toBe(200)
    expect(q.query.mock.calls.at(-1)[1]).toEqual([3, 1, 'institution-interfaces', 'VISUALIZAR'])

    q.query.mockClear()
    expect((await request(appWith(CLIENT_ADMIN, delegatedSuperGuard('institution-interfaces', q as any))).get('/x')).status).toBe(403)
    expect(q.query).not.toHaveBeenCalled()
  })

  it('porta delegada sem sessão → 401; banco fora → erro ao handler, nunca libera', async () => {
    expect((await request(appWith(null, delegatedSuperGuard('institution-interfaces'))).get('/x')).status).toBe(401)
    const q = { query: jest.fn().mockRejectedValue(new Error('ECONNREFUSED')) }
    const r = await request(appWith(SETES_USER, delegatedSuperGuard('institution-interfaces', q as any))).get('/x')
    expect(r.status).toBe(500)
  })
})

describe('o handler global da casa responde o HttpError das rotas novas', () => {
  it('409 do fato da janela com o código; 400 com fields', async () => {
    const app = createApp({ pool: { query: async () => [[{ ok: 1 }], []] } as any })
    // rota de sonda montada DEPOIS do app: o handler 404 viria antes — monta um app à parte com o handler de erro do createApp
    const probe = express()
    probe.get('/a', (_req, _res, next) => next(new HttpError(409, 'janela', undefined, ErrorCodes.ACCESS_WRITE_CUTOVER_PENDING)))
    probe.get('/b', (_req, _res, next) => next(new HttpError(400, 'faltou', [{ field: 'email', message: 'x' }], ErrorCodes.REQUIRED_FIELDS)))
    const handler = (app as any)._router.stack.at(-1).handle
    probe.use(handler)
    const a = await request(probe).get('/a')
    expect([a.status, a.body]).toEqual([409, { error: 'janela', code: 'ACCESS_WRITE_CUTOVER_PENDING' }])
    const b = await request(probe).get('/b')
    expect([b.status, b.body]).toEqual([400, { error: 'faltou', code: 'REQUIRED_FIELDS', fields: [{ field: 'email', message: 'x' }] }])
  })
})
