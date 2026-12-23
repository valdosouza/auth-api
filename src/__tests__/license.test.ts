/// <reference types="jest" />
// auth-api:AUTH.E2.P4, mudança 8 da ficha: a LICENÇA (o vínculo estabelecimento × interfaces). Porto, sobre o central e o contrato
// FALSOS (o pool e o repositório das procedures dublados), de `setes-api src/__tests__/` @ aa94dc0:
//   - `institution-interfaces-d-pv34.test.ts` (UMA marca, idempotente, nas duas portas; corpo/id inválidos; D-PV35; D-PV38);
//   - `super-delegation-d-pv11.test.ts` (a guarda delegada — o super passa; admin da Setes sem a liberação não; outra institution não);
//   - `structural-interfaces-boot-d-tm29.test.ts` (o passo do boot: cada ativa recebe as que faltam, idempotente, A-TM11, aviso do
//     catálogo, erro propaga) — com a regra NOVA: sem o fato da janela o passo não escreve e o boot sobe;
//   - blocos (1), (3), (5) e (6) de `adversarial-pv11-gate.test.ts` (truques de URL, a própria Setes, o corpo da marca, o alvo).
// O que o setes-api provava pelo SQL do contrato (INSERT/UPDATE em `tb_institution_has_interface`) aqui se prova pelas CHAMADAS às procedures
// (o SQL delas é da `tenant-writers.live.test.ts`).
jest.mock('../db/connection', () => {
  const query = jest.fn()
  return { __esModule: true, default: { query, getConnection: jest.fn() }, getPool: jest.fn(), setPool: jest.fn() }
})
jest.mock('../tenant-write/tenant-write.repository')
jest.mock('../access-write/with-access-write', () => ({
  ...jest.requireActual('../access-write/with-access-write'),
  withAccessWrite: jest.fn(),
}))

import fs from 'fs'
import path from 'path'
import express, { NextFunction, Request, Response } from 'express'
import request from 'supertest'
import pool from '../db/connection'
import * as tw from '../tenant-write/tenant-write.repository'
import { withAccessWrite, cutoverPendingError } from '../access-write/with-access-write'
import { superGuard, delegatedSuperGuard } from '../http/guards'
import { institutionsRouter, institutionInterfacesRouter } from '../license/routes'
import {
  STRUCTURAL_INTERFACE_KEYS, grantStructuralInterfacesToActive, isSellableInterface, isStructuralInterface,
} from '../license/license'
import { HttpError } from '../http/errors'

const m = (f: unknown) => f as jest.Mock
const q = m(pool.query)

// ── o central e os contratos falsos ───────────────────────────────────────────────────────────────────────────────────────────────────
// `v` = a marca `vendor_only` (auth-api:AUTH.E4.P1): 'S' nas telas do grupo "Super" dos dados (como o script central 89 faz), 'N' nas outras
interface Iface { id: number; k: string; kind: string; group: string; v: 'S' | 'N'; deleted?: boolean }
const CAT: Iface[] = [
  { id: 1, k: 'users', kind: 'T', group: 'Administração', v: 'N' },
  { id: 2, k: 'modules', kind: 'T', group: 'Administração', v: 'N' },
  { id: 3, k: 'interface-configs', kind: 'T', group: 'Administração', v: 'N' },
  { id: 4, k: 'establishment', kind: 'T', group: 'Administração', v: 'N' },
  { id: 5, k: 'interface-fields', kind: 'T', group: 'Administração', v: 'N' },
  { id: 6, k: 'general-configs', kind: 'T', group: 'Administração', v: 'N' },
  { id: 9, k: 'customers', kind: 'T', group: 'Cadastros', v: 'N' },
  { id: 10, k: 'export-nfe', kind: 'R', group: 'Fiscal', v: 'N' },
  { id: 11, k: 'institution-interfaces', kind: 'T', group: 'Super', v: 'S' },
  { id: 12, k: 'privileges', kind: 'T', group: 'Super', v: 'S' },
  { id: 13, k: 'old', kind: 'T', group: 'Cadastros', v: 'N', deleted: true },
  { id: 14, k: 'a-config', kind: 'C', group: 'Cadastros', v: 'N' },
]
interface Inst { id: number; schema: string; name: string; active: string; deleted?: boolean }
let catalog: Iface[]
let institutions: Inst[]
/** `schema:institution:interface` → { active, deleted } */
let licenses: Map<string, { active: string; deleted: string }>
/** `schema:user:interfaceKey:PRIVILEGIO` na `vw_user_access`. */
let granted: Set<string>
let cutover: boolean
const calls: string[] = []

function answer(sql: string, params: any[] = []): [unknown[], unknown[]] {
  const s = sql.replace(/\s+/g, ' ')
  if (/^SELECT cutover_at AS cutoverAt FROM tb_access_write_cutover WHERE id = 1$/.test(s)) return [[{ cutoverAt: cutover ? '2026-12-12 10:00:00' : null }], []]
  if (/SELECT schema_name AS schemaName FROM \S+\.tb_institution WHERE id = \? AND deleted = 'N'/.test(s)) {
    const r = institutions.find(i => i.id === params[0] && !i.deleted)
    return [r ? [{ schemaName: r.schema }] : [], []]
  }
  if (/FROM \S+\.tb_interface WHERE id = \? AND deleted = 'N'/.test(s)) {
    const r = catalog.find(i => i.id === params[0] && !i.deleted)
    return [r ? [{ id: r.id, interfaceKey: r.k, kind: r.kind, groupDefault: r.group, vendorOnly: r.v }] : [], []]
  }
  if (/WHERE i18n_key IN \(\?\) AND deleted = 'N'/.test(s)) {
    return [catalog.filter(i => !i.deleted && (params[0] as string[]).includes(i.k)).sort((a, b) => a.id - b.id)
      .map(i => ({ id: i.id, interfaceKey: i.k })), []]
  }
  if (/LEFT JOIN `(\w+)`\.tb_institution_has_interface/.test(s)) {
    const schema = /LEFT JOIN `(\w+)`/.exec(s)![1]
    const sellableOnly = /i\.kind IN \('T', 'R'\)/.test(s)
    return [catalog.filter(i => !i.deleted && (!sellableOnly || isSellableInterface({ kind: i.kind, vendorOnly: i.v })))
      .map(i => {
        const l = licenses.get(`${schema}:${params[0]}:${i.id}`)
        return { id: i.id, description: i.k, groupDefault: i.group, kind: i.kind, granted: l && l.active === 'S' && l.deleted === 'N' ? 1 : 0 }
      }), []]
  }
  if (/SELECT id, schema_name AS schemaName FROM \S+\.tb_institution WHERE active = 'S' AND deleted = 'N'/.test(s)) {
    return [institutions.filter(i => i.active === 'S' && !i.deleted).map(i => ({ id: i.id, schemaName: i.schema })), []]
  }
  if (/INNER JOIN \S+\.tb_entity e ON e\.id = i\.id/.test(s)) {
    const [excl, , like] = params
    const rows = institutions.filter(i => !i.deleted && (excl == null || i.id !== excl)
      && (like == null || i.name.toLowerCase().includes(String(like).replace(/%/g, '').toLowerCase())))
    if (/COUNT\(\*\)/.test(s)) return [[{ total: rows.length }], []]
    return [rows.map(i => ({ id: i.id, name: i.name, active: i.active })), []]
  }
  // o `page_size` configurado da lista (interface-config): sem configuração, a página padrão
  if (/SELECT id FROM \S+\.tb_interface WHERE i18n_key = \? AND deleted = 'N' LIMIT 1/.test(s)) return [[], []]
  if (/vw_user_access/.test(s)) {
    const schema = /FROM `(\w+)`\.vw_user_access/.exec(s)![1]
    return [granted.has(`${schema}:${params[0]}:${params[2]}:${params[3]}`) ? [{ 1: 1 }] : [], []]
  }
  throw new Error(`SQL inesperado no teste: ${s}`)
}

const conn = { query: jest.fn() }

beforeEach(() => {
  jest.clearAllMocks()
  calls.length = 0
  catalog = CAT.map(i => ({ ...i }))
  institutions = [
    { id: 1, schema: 'setes_setes', name: 'Setes', active: 'S' },
    { id: 7, schema: 'setes_acme', name: 'Acme', active: 'S' },
    { id: 8, schema: 'setes_acme', name: 'Acme Filial', active: 'S' },
    { id: 20, schema: 'setes_parada', name: 'Parada', active: 'N' },
    { id: 21, schema: 'setes_apagada', name: 'Apagada', active: 'S', deleted: true },
  ]
  licenses = new Map()
  granted = new Set()
  cutover = true
  q.mockImplementation(async (sql: string, params?: any[]) => answer(sql, params))
  m(withAccessWrite).mockImplementation(async (fn: (c: unknown) => Promise<unknown>) => {
    calls.push('withAccessWrite')
    if (!cutover) throw cutoverPendingError()
    return fn(conn)
  })
  m(tw.lockLicense).mockImplementation(async (_c, schema, inst, iface) => {
    calls.push(`lock ${schema}:${inst}:${iface}`)
    return licenses.get(`${schema}:${inst}:${iface}`) ?? null
  })
  m(tw.upsertLicense).mockImplementation(async (_c, schema, inst, iface, linked) => {
    calls.push(`upsert ${schema}:${inst}:${iface}:${linked ? 'S' : 'N'}`)
    const key = `${schema}:${inst}:${iface}`
    if (linked) licenses.set(key, { active: 'S', deleted: 'N' })
    else if (licenses.has(key)) licenses.set(key, { ...licenses.get(key)!, active: 'N' })
  })
  m(tw.insertMissingLicenses).mockImplementation(async (_c, schema, inst, ids: number[]) => {
    let created = 0
    for (const id of ids) {
      const key = `${schema}:${inst}:${id}`
      if (!licenses.has(key)) { licenses.set(key, { active: 'S', deleted: 'N' }); created++ }
    }
    calls.push(`missing ${schema}:${inst}:${ids.join(',')}=${created}`)
    return created
  })
})

const writes = () => calls.filter(c => /^(upsert|missing)/.test(c) && !/=0$/.test(c))
const nothingWritten = () => expect(writes()).toEqual([])

// ── o app de teste: a sessão vem do cabeçalho (o authMiddleware é da `auth.middleware.test`) ─────────────────────────────────────────
const SESSIONS: Record<string, object> = {
  SUPER:       { institutionId: 1, userId: 1, schemaName: 'setes_setes', profile: 'super', vendor: true },
  SETES_ADMIN: { institutionId: 1, userId: 5, schemaName: 'setes_setes', profile: 'admin', vendor: true },
  SETES_USER:  { institutionId: 1, userId: 9, schemaName: 'setes_setes', profile: 'user', vendor: true },
  ACME_ADMIN:  { institutionId: 7, userId: 30, schemaName: 'setes_acme', profile: 'admin', vendor: false },
  ACME_SUPER:  { institutionId: 7, userId: 31, schemaName: 'setes_acme', profile: 'super', vendor: false },
}
function makeApp() {
  const app = express()
  app.use(express.json())
  app.use((req: Request, _res: Response, next: NextFunction) => {
    const who = String(req.headers.authorization ?? '')
    if (SESSIONS[who]) req.institution = SESSIONS[who] as any
    next()
  })
  app.use('/v1/institutions', superGuard, institutionsRouter)
  app.use('/v1/institution-interfaces', delegatedSuperGuard('institution-interfaces'), institutionInterfacesRouter)
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    res.status(err instanceof HttpError ? err.statusCode : 500).json({ error: String(err) })
  })
  return app
}
const app = makeApp()
const mark = (who: string, id: number | string, iface: number | string, body: unknown = { linked: true }, door = 'institution-interfaces') =>
  request(app).put(door === 'admin' ? `/v1/institutions/${id}/interfaces/${iface}` : `/v1/institution-interfaces/${id}/interfaces/${iface}`)
    .set('Authorization', who).send(body as object)

describe('D-PV35 — a lista das estruturais e o vendável', () => {
  it('as estruturais do main (D-TM31): as 6 de hoje; `terminals` ainda NÃO', () => {
    expect(STRUCTURAL_INTERFACE_KEYS).toEqual(['users', 'modules', 'interface-configs', 'establishment', 'interface-fields', 'general-configs'])
    expect(isStructuralInterface('terminals')).toBe(false)
    expect(isStructuralInterface(null)).toBe(false)
  })
  // auth-api:AUTH.E4.P1 (PM-33): pela marca `vendor_only`, não mais pelo nome do grupo
  it("vendável = T ou R com a marca 'N'", () => {
    expect(isSellableInterface({ kind: 'T', vendorOnly: 'N' })).toBe(true)
    expect(isSellableInterface({ kind: 'R', vendorOnly: 'N' })).toBe(true)
    expect(isSellableInterface({ kind: 'C', vendorOnly: 'N' })).toBe(false)
    expect(isSellableInterface({ kind: 'T', vendorOnly: 'S' })).toBe(false)
  })
})

describe('D-PV34 — UMA marca por vez, idempotente, nas duas portas', () => {
  it('conceder o que não existe grava; o já concedido não escreve; revogar grava N; revogar o revogado não escreve — tudo em withAccessWrite', async () => {
    const steps: [boolean, boolean][] = [[true, true], [true, false], [false, true], [false, false]]
    for (const [linked, changed] of steps) {
      const r = await mark('SUPER', 7, 9, { linked }, 'admin')
      expect([r.status, r.body.data]).toEqual([200, { interfaceId: 9, linked, changed }])
    }
    expect(writes()).toEqual(['upsert setes_acme:7:9:S', 'upsert setes_acme:7:9:N'])
    // cada marca: a transação, a leitura TRAVANTE, e só então a escrita
    expect(calls.filter(c => /^(withAccessWrite|lock)/.test(c)).length).toBe(8)
    expect(calls.slice(0, 3)).toEqual(['withAccessWrite', 'lock setes_acme:7:9', 'upsert setes_acme:7:9:S'])
  })
  it('a marca vale para a institution ALVO pela chave dela (a filial do mesmo schema não herda — D-GE4)', async () => {
    await mark('SUPER', 7, 9, { linked: true }, 'admin')
    const r = await request(app).get('/v1/institutions/8/interfaces').set('Authorization', 'SUPER')
    expect(r.body.data.find((i: any) => i.id === 9).granted).toBe(false)
    const r7 = await request(app).get('/v1/institutions/7/interfaces').set('Authorization', 'SUPER')
    expect(r7.body.data.find((i: any) => i.id === 9).granted).toBe(true)
  })
  it('corpo inválido, interfaceId inválido (0, -1, 1.5, abc) e fora do catálogo/excluída → 400, nada gravado', async () => {
    for (const door of ['admin', 'institution-interfaces']) {
      for (const body of [{}, { linked: 'true' }, { linked: 1 }, null]) {
        expect([door, body, (await mark('SUPER', 7, 9, body, door)).status]).toEqual([door, body, 400])
      }
      for (const id of ['0', '-1', '1.5', 'abc']) expect([door, id, (await mark('SUPER', 7, id, undefined, door)).status]).toEqual([door, id, 400])
      for (const id of [99, 13]) {
        const r = await mark('SUPER', 7, id, undefined, door)
        expect([door, id, r.status, r.body.fields?.[0]?.field]).toEqual([door, id, 400, 'interfaceId'])
      }
    }
    nothingWritten()
    expect(calls).not.toContain('withAccessWrite')
  })
  it('sem o fato da janela → 409 ACCESS_WRITE_CUTOVER_PENDING nas duas portas e no onboarding, nada gravado', async () => {
    cutover = false
    for (const door of ['admin', 'institution-interfaces']) {
      const r = await mark('SUPER', 7, 9, { linked: true }, door)
      expect([door, r.status, r.body.code]).toEqual([door, 409, 'ACCESS_WRITE_CUTOVER_PENDING'])
    }
    const s = await request(app).post('/v1/institutions/7/structural-interfaces').set('Authorization', 'SUPER')
    expect([s.status, s.body.code]).toEqual([409, 'ACCESS_WRITE_CUTOVER_PENDING'])
    nothingWritten()
  })
})

describe('D-PV35 — a porta delegada: só vendáveis, estruturais não se revogam', () => {
  it('revogar estrutural (users) → 409 INTERFACE_STRUCTURAL_LOCKED; concedê-la pode', async () => {
    const r = await mark('SUPER', 7, 1, { linked: false })
    expect([r.status, r.body.code]).toEqual([409, 'INTERFACE_STRUCTURAL_LOCKED'])
    nothingWritten()
    expect((await mark('SUPER', 7, 1, { linked: true })).status).toBe(200)
    expect(writes()).toEqual(['upsert setes_acme:7:1:S'])
  })
  it('tela do grupo Super (inclusive a própria delegável) e config → 400 INTERFACE_NOT_SELLABLE; recurso R vendável passa', async () => {
    for (const id of [11, 12, 14]) {
      const r = await mark('SUPER', 7, id)
      expect([id, r.status, r.body.code]).toEqual([id, 400, 'INTERFACE_NOT_SELLABLE'])
    }
    nothingWritten()
    expect((await mark('SUPER', 7, 10)).status).toBe(200)
  })
  it('a lista da porta delegada vem só com as vendáveis; a do Super, o catálogo inteiro vivo', async () => {
    const d = await request(app).get('/v1/institution-interfaces/7').set('Authorization', 'SUPER')
    expect(d.body.data.map((i: any) => i.id)).toEqual([1, 2, 3, 4, 5, 6, 9, 10])
    const s = await request(app).get('/v1/institutions/7/interfaces').set('Authorization', 'SUPER')
    expect(s.body.data.map((i: any) => i.id)).toEqual([1, 2, 3, 4, 5, 6, 9, 10, 11, 12, 14])
  })
  it('a aba do Super no Estabelecimento é a porta sem a regra: revoga estrutural e concede tela do grupo Super', async () => {
    licenses.set('setes_acme:7:1', { active: 'S', deleted: 'N' })
    expect((await mark('SUPER', 7, 1, { linked: false }, 'admin')).body.data).toEqual({ interfaceId: 1, linked: false, changed: true })
    expect((await mark('SUPER', 7, 11, { linked: true }, 'admin')).status).toBe(200)
  })
})

describe('D-PV11 — a guarda delegada', () => {
  it('o super passa sempre, sem ler a vw_user_access', async () => {
    expect((await request(app).get('/v1/institution-interfaces').set('Authorization', 'SUPER')).status).toBe(200)
    expect(q.mock.calls.some(c => /vw_user_access/.test(String(c[0])))).toBe(false)
  })
  it('(b) o ADMIN da Setes SEM a liberação é barrado; com VISUALIZAR lê; ALTERAR é preciso para gravar', async () => {
    expect((await request(app).get('/v1/institution-interfaces').set('Authorization', 'SETES_ADMIN')).status).toBe(403)
    granted = new Set(['setes_setes:5:institution-interfaces:VISUALIZAR'])
    expect((await request(app).get('/v1/institution-interfaces').set('Authorization', 'SETES_ADMIN')).status).toBe(200)
    expect((await request(app).get('/v1/institution-interfaces/7').set('Authorization', 'SETES_ADMIN')).status).toBe(200)
    expect((await mark('SETES_ADMIN', 7, 9)).status).toBe(403)
    nothingWritten()
    granted.add('setes_setes:5:institution-interfaces:ALTERAR')
    expect((await mark('SETES_ADMIN', 7, 9)).status).toBe(200)
  })
  it('(c) o liberado NÃO lê nem grava o vínculo da PRÓPRIA Setes (403 SETES_INTERFACES_SUPER_ONLY) e a lista a esconde; o Super lê', async () => {
    granted = new Set(['setes_setes:9:institution-interfaces:VISUALIZAR', 'setes_setes:9:institution-interfaces:ALTERAR'])
    const g = await request(app).get('/v1/institution-interfaces/1').set('Authorization', 'SETES_USER')
    expect([g.status, g.body.code]).toEqual([403, 'SETES_INTERFACES_SUPER_ONLY'])
    const w = await mark('SETES_USER', 1, 9)
    expect([w.status, w.body.code]).toEqual([403, 'SETES_INTERFACES_SUPER_ONLY'])
    nothingWritten()
    const l = await request(app).get('/v1/institution-interfaces').set('Authorization', 'SETES_USER')
    expect(l.body.data.map((r: any) => r.id)).not.toContain(1)
    const ls = await request(app).get('/v1/institution-interfaces').set('Authorization', 'SUPER')
    expect(ls.body.data.map((r: any) => r.id)).toContain(1)
    expect((await request(app).get('/v1/institution-interfaces/1').set('Authorization', 'SUPER')).status).toBe(200)
  })
  it('a tela não existe para os clientes: admin de outra institution (mesmo com o par na view dele) e "super" fora da Setes → 403', async () => {
    granted = new Set(['setes_acme:30:institution-interfaces:VISUALIZAR', 'setes_acme:31:institution-interfaces:VISUALIZAR'])
    for (const who of ['ACME_ADMIN', 'ACME_SUPER']) {
      expect([who, (await request(app).get('/v1/institution-interfaces').set('Authorization', who)).status]).toEqual([who, 403])
    }
  })
  it('a porta do Super em /v1/institutions é só do Super: admin e usuário da Setes, mesmo liberados na delegada → 403', async () => {
    granted = new Set(['setes_setes:5:institution-interfaces:VISUALIZAR', 'setes_setes:5:institution-interfaces:ALTERAR'])
    for (const who of ['SETES_ADMIN', 'SETES_USER', 'ACME_ADMIN']) {
      expect((await request(app).get('/v1/institutions/7/interfaces').set('Authorization', who)).status).toBe(403)
      expect((await mark(who, 7, 9, { linked: true }, 'admin')).status).toBe(403)
      expect((await request(app).post('/v1/institutions/7/structural-interfaces').set('Authorization', who)).status).toBe(403)
    }
    nothingWritten()
  })
})

describe('adversarial-pv11-gate — (1) truques de URL, (6) o alvo', () => {
  const tricks: Array<[string, string]> = [
    ['get', '/v1/institution-interfaces'], ['get', '/v1/Institution-Interfaces'], ['get', '/v1/INSTITUTION-INTERFACES/7'],
    ['get', '/v1/institution-interfaces/'], ['get', '/v1/institution-interfaces/7/'], ['get', '/v1/institution-interfaces/%37'],
    ['get', '/v1/institution-interfaces//7'], ['head', '/v1/institution-interfaces'],
    ['put', '/v1/institution-interfaces/7/interfaces/9'], ['put', '/v1/Institution-Interfaces/7/interfaces/9/'],
    ['put', '/v1/institution-interfaces/7'], ['post', '/v1/institution-interfaces/7/interfaces/9'],
    ['patch', '/v1/institution-interfaces/7/interfaces/9'], ['delete', '/v1/institution-interfaces/7/interfaces/9'],
  ]
  it('[RESISTIU] admin e usuário da Setes sem vínculo: toda variação de caminho/verbo → 403, nada gravado', async () => {
    for (const who of ['SETES_ADMIN', 'SETES_USER']) {
      for (const [verb, url] of tricks) {
        const req = (request(app) as any)[verb](url).set('Authorization', who)
        const r = ['get', 'head'].includes(verb) ? await req : await req.send({ linked: true })
        expect([who, url, verb, r.status]).toEqual([who, url, verb, 403])
      }
    }
    nothingWritten()
  })
  it('[RESISTIU] só VISUALIZAR: "method override" não transforma o PUT em GET; HEAD com VISUALIZAR passa e não grava', async () => {
    granted = new Set(['setes_setes:9:institution-interfaces:VISUALIZAR'])
    const r = await request(app).put('/v1/institution-interfaces/7/interfaces/9?_method=GET')
      .set('Authorization', 'SETES_USER').set('X-HTTP-Method-Override', 'GET').send({ linked: true })
    expect(r.status).toBe(403)
    expect((await request(app).head('/v1/institution-interfaces').set('Authorization', 'SETES_USER')).status).toBe(200)
    nothingWritten()
  })
  it('[RESISTIU] com V+A: POST/DELETE pedem INSERIR/EXCLUIR → 403; o PUT da lista inteira não existe (404)', async () => {
    granted = new Set(['setes_setes:9:institution-interfaces:VISUALIZAR', 'setes_setes:9:institution-interfaces:ALTERAR'])
    for (const verb of ['post', 'delete']) {
      expect((await (request(app) as any)[verb]('/v1/institution-interfaces/7/interfaces/9').set('Authorization', 'SETES_USER').send({ linked: true })).status).toBe(403)
    }
    expect((await request(app).put('/v1/institution-interfaces/7').set('Authorization', 'SETES_USER').send({ interfaceIds: [9] })).status).toBe(404)
    nothingWritten()
  })
  it('[RESISTIU] alvo inexistente/soft-deletado (0, -0, 21, 99999) → 404 no GET e na marca; id inválido → 400; a busca filtra deleted', async () => {
    granted = new Set(['setes_setes:9:institution-interfaces:VISUALIZAR', 'setes_setes:9:institution-interfaces:ALTERAR'])
    for (const id of ['0', '-0', '21', '99999']) {
      expect([id, (await request(app).get(`/v1/institution-interfaces/${id}`).set('Authorization', 'SETES_USER')).status]).toEqual([id, 404])
      expect([id, (await mark('SETES_USER', id, 9)).status]).toEqual([id, 404])
    }
    for (const id of ['-1', 'abc', '1;DROP', '1%27']) expect([id, (await mark('SETES_USER', id, 9)).status]).toEqual([id, 400])
    nothingWritten()
    for (const s of q.mock.calls.map(c => String(c[0])).filter(s => /schema_name AS schemaName/.test(s))) expect(s).toMatch(/deleted = 'N'/)
  })
  it('[RESISTIU] filtro da lista com curingas LIKE vai escapado e por placeholder', async () => {
    await request(app).get(`/v1/institution-interfaces?filter=${encodeURIComponent("%_'; DROP TABLE x --")}`).set('Authorization', 'SUPER')
    const call = q.mock.calls.find(c => /INNER JOIN \S+\.tb_entity/.test(String(c[0])) && /LIMIT/.test(String(c[0])))!
    expect(String(call[0])).not.toMatch(/DROP/)
    expect(call[1][2]).toBe("%\\%\\_'; DROP TABLE x --%")
  })
})

describe('D-TM29 — as estruturais: o onboarding e o passo do boot (T4)', () => {
  const bootPool = () => ({ query: q, getConnection: jest.fn() }) as any

  it('o onboarding (POST, super) concede as 6 que faltam ao estabelecimento ALVO numa withAccessWrite; a 2ª vez não cria nada', async () => {
    const r = await request(app).post('/v1/institutions/7/structural-interfaces').set('Authorization', 'SUPER')
    expect([r.status, r.body.data]).toEqual([200, { catalog: 6, created: 6, missingKeys: [] }])
    expect(writes()).toEqual(['missing setes_acme:7:1,2,3,4,5,6=6'])
    const r2 = await request(app).post('/v1/institutions/7/structural-interfaces').set('Authorization', 'SUPER')
    expect(r2.body.data.created).toBe(0)
    expect((await request(app).post('/v1/institutions/21/structural-interfaces').set('Authorization', 'SUPER')).status).toBe(404)
  })
  it('cada institution ATIVA recebe todas — inclusive a filial do mesmo schema; inativa e apagada ficam de fora; numa transação só', async () => {
    const out = await grantStructuralInterfacesToActive(bootPool())
    expect(out).toBe('3 estabelecimento(s) ativo(s), 18 concessão(ões) nova(s) [1:+6 7:+6 8:+6]')
    expect(calls.filter(c => c === 'withAccessWrite')).toEqual(['withAccessWrite'])
    expect([...licenses.keys()].some(k => /setes_parada|setes_apagada/.test(k))).toBe(false)
  })
  it('IDEMPOTENTE e A-TM11: a 2ª rodada não cria nada; a REVOGADA ou apagada não volta, só a que falta nasce', async () => {
    await grantStructuralInterfacesToActive(bootPool())
    licenses.set('setes_acme:7:1', { active: 'N', deleted: 'N' })
    licenses.set('setes_acme:7:2', { active: 'S', deleted: 'S' })
    licenses.delete('setes_acme:7:3')
    const out = await grantStructuralInterfacesToActive(bootPool())
    expect(out).toBe('3 estabelecimento(s) ativo(s), 1 concessão(ões) nova(s) [7:+1]')
    expect(licenses.get('setes_acme:7:1')).toEqual({ active: 'N', deleted: 'N' })
    expect(licenses.get('setes_acme:7:2')).toEqual({ active: 'S', deleted: 'S' })
  })
  it('estrutural fora do catálogo = AVISO no resumo; catálogo vazio não escreve nem abre transação', async () => {
    catalog = catalog.filter(i => i.k !== 'general-configs')
    expect(await grantStructuralInterfacesToActive(bootPool())).toMatch(/AVISO: fora do catálogo central: general-configs$/)
    jest.clearAllMocks(); calls.length = 0
    q.mockImplementation(async (sql: string, params?: any[]) => answer(sql, params))
    catalog = catalog.filter(i => !STRUCTURAL_INTERFACE_KEYS.includes(i.k))
    expect(await grantStructuralInterfacesToActive(bootPool())).toMatch(/0 concessão/)
    expect(calls).toEqual([])
  })
  it('SEM o fato da janela: não escreve, o boot SOBE e o resumo diz por quê', async () => {
    cutover = false
    expect(await grantStructuralInterfacesToActive(bootPool())).toBe('sem o fato da janela: nenhuma estrutural concedida — até a janela concede o setes-api')
    nothingWritten()
    // nem LÊ o central (o boot antes da janela não depende do GRANT de leitura do registro — gates 2026-12-13)
    expect(q.mock.calls.map(c => String(c[0]))).toEqual(['SELECT cutover_at AS cutoverAt FROM tb_access_write_cutover WHERE id = 1'])
  })
  it('outro erro de banco PROPAGA (o boot não sobe)', async () => {
    m(tw.insertMissingLicenses).mockRejectedValueOnce(Object.assign(new Error('deadlock'), { errno: 1213 }))
    await expect(grantStructuralInterfacesToActive(bootPool())).rejects.toThrow(/deadlock/)
  })
})

const code = (f: string) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').split(/\r?\n/).filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n')
function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory()
    ? (e.name === '__tests__' ? [] : walk(path.join(dir, e.name))) : /\.ts$/.test(e.name) ? [path.join(dir, e.name)] : [])
}

describe('cerca: o escritor da licença e o passo do boot', () => {
  it('nenhum SQL de escrita em tb_institution_has_interface em src/ — a escrita é só das procedures (`sp_license_*`)', () => {
    const root = path.join(__dirname, '..')
    const writers = walk(root).filter(f => /\b(INSERT|REPLACE|UPDATE|DELETE)\b[^`]*tb_institution_has_interface/i.test(code(path.relative(root, f))))
    expect(writers).toEqual([])
    expect(code('license/license.ts')).not.toMatch(/\.query\([^)]*CALL/)
  })
  // auth-api:AUTH.E2.P7 (mudança 5): o boot lê o fato da janela pela conta de migração (`migrationPool`, `src/boot.ts`)
  it('o boot chama o passo das estruturais DEPOIS do fato da janela (comentários não contam)', () => {
    const b = code('boot.ts')
    expect(b.indexOf('deps.assertCutover(migrationPool)')).toBeGreaterThan(-1)
    expect(b.indexOf('deps.grantStructural(pool)')).toBeGreaterThan(b.indexOf('deps.assertCutover(migrationPool)'))
    expect(b).toMatch(/grantStructural: grantStructuralInterfacesToActive/)
  })
})
