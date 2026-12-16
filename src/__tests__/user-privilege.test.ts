/// <reference types="jest" />
// auth-api:AUTH.E2.P4, mudança 10 da ficha: a CONCESSÃO de privilégios por estabelecimento. Porto, sobre o central e o contrato FALSOS (o
// pool dublado) e a procedure dublada (`setUserPrivileges`), de `setes-api src/__tests__/` @ aa94dc0:
//   - `grupo-e3-privilegio-por-estabelecimento.test.ts` (T3 — a concessão é lida e gravada pela institution ALVO; a cerca "todo SQL que
//     toca tb_user_has_privilege nomeia a institution");
//   - `users-privileges-admin-profile.test.ts` (D-PV5 — a lista exclui users e establishment);
//   - a parte do `withVisualizar` de `users-d-pv48-d-pv58.test.ts` (D-PV57/D-PV58/D-PV59);
//   - os blocos de privilégios de `users.test.ts` (alvo, vínculo, catálogo, D-PV5, D-PV11);
//   - o bloco (2) de `adversarial-pv11-gate.test.ts` (auto-concessão pelo cadastro de privilégios), pela rota `PUT /v1/users/:id/privileges`.
// O SQL do INSERT/UPDATE da concessão (que o setes-api provava) é o da procedure (`tenant-writers.live.test.ts` e `user-privilege.live`).
jest.mock('../db/connection', () => ({ __esModule: true, default: { query: jest.fn(), getConnection: jest.fn() } }))
jest.mock('../tenant-write/tenant-write.repository')
jest.mock('../access-write/with-access-write', () => ({ ...jest.requireActual('../access-write/with-access-write'), withAccessWrite: jest.fn() }))

import { tenantViewStatements } from '../access-views'
import fs from 'fs'
import path from 'path'
import express, { NextFunction, Request, Response } from 'express'
import request from 'supertest'
import pool from '../db/connection'
import * as tw from '../tenant-write/tenant-write.repository'
import { withAccessWrite, cutoverPendingError } from '../access-write/with-access-write'
import { adminGuard } from '../http/guards'
import usersRoutes from '../users/users.routes'
import {
  fetchUserPrivileges, saveUserPrivileges, withVisualizar, PRIVILEGE_VISUALIZAR, ADMIN_PROFILE_INTERFACE_KEYS, DELEGABLE_SUPER_INTERFACES,
} from '../user-privilege/user-privilege'
import type { UserScope } from '../users/users.service'

const m = (f: unknown) => f as jest.Mock
const q = m(pool.query)
const V = PRIVILEGE_VISUALIZAR, A = 2, T = 9
const SUPER: UserScope = { isSuper: true, institutionId: 1, schemaName: 'setes_setes', userId: 1 }
const SETES_ADMIN: UserScope = { isSuper: false, institutionId: 1, schemaName: 'setes_setes', userId: 2 }
const ACME_ADMIN: UserScope = { isSuper: false, institutionId: 7, schemaName: 'setes_acme', userId: 30 }

// o central falso: interfaces (41 = a delegável; 43 = linha soft-deletada com a mesma chave), catálogo e o que cada par tem
const IFACES: Record<number, { key: string; deleted?: boolean; catalog: number[] }> = {
  10: { key: 'customers', catalog: [1, A, V, T] }, 11: { key: 'users', catalog: [1, A, V] }, 12: { key: 'establishment', catalog: [A, V] },
  13: { key: 'modules', catalog: [A, V] }, 14: { key: 'report', catalog: [3] },
  41: { key: 'institution-interfaces', catalog: [A, V] }, 43: { key: 'institution-interfaces', deleted: true, catalog: [A, V] },
}
const INSTITUTIONS: Record<number, string> = { 1: 'setes_setes', 7: 'setes_acme', 8: 'setes_acme' }
/** `institution:user` com vínculo ativo (ou convite pendente). */
let links: Set<string>
/** `schema:institution:user:interface:privilege` concedido. */
let granted: Set<string>
let cutover: boolean

function answer(sql: string, params: any[] = []): [unknown[], unknown[]] {
  const s = sql.replace(/\s+/g, ' ')
  if (/FROM \S+\.tb_user WHERE id = \? AND deleted = 'N'/.test(s)) return [[2, 9, 30, 40].includes(params[0]) ? [{ 1: 1 }] : [], []]
  if (/SELECT schema_name AS schemaName FROM \S+\.tb_institution WHERE id = \?/.test(s)) return [INSTITUTIONS[params[0]] ? [{ schemaName: INSTITUTIONS[params[0]] }] : [], []]
  if (/FROM \S+\.tb_institution_has_user WHERE tb_user_id = \? AND tb_institution_id = \?/.test(s)) return [links.has(`${params[1]}:${params[0]}`) ? [{ 1: 1 }] : [], []]
  if (/SELECT i18n_key AS i18nKey, deleted FROM \S+\.tb_interface WHERE id = \?/.test(s)) {
    const i = IFACES[params[0]]
    return [i ? [{ i18nKey: i.key, deleted: i.deleted ? 'S' : 'N' }] : [], []]
  }
  if (/SELECT tb_privilege_id AS privilegeId FROM \S+\.vw_interface_privilege/.test(s)) return [(IFACES[params[0]]?.catalog ?? []).map(p => ({ privilegeId: p })), []]
  if (/FROM `(\w+)`\.tb_institution_has_interface ihi/.test(s)) {
    const schema = /FROM `(\w+)`\.tb_institution_has_interface/.exec(s)![1]
    const [user, inst, inst2, excluded] = params
    expect(inst).toBe(inst2)
    const out: any[] = []
    for (const [id, i] of Object.entries(IFACES)) {
      if (i.deleted || (excluded as string[]).includes(i.key) || Number(id) === 41) continue
      for (const p of i.catalog) out.push({ interfaceId: Number(id), description: i.key, i18nKey: i.key, groupDefault: 'G', moduleNames: null,
        privilegeId: p, privilegeDescription: `P${p}`, granted: granted.has(`${schema}:${inst}:${user}:${id}:${p}`) ? 'S' : 'N' })
    }
    return [out, []]
  }
  if (/WHERE i\.deleted = 'N' AND i\.i18n_key IN \(\?\)/.test(s)) {
    const schema = /LEFT JOIN `(\w+)`\.tb_user_has_privilege/.exec(s)![1]
    const [user, inst] = params
    return [[A, V].map(p => ({ interfaceId: 41, description: 'Interfaces dos clientes', i18nKey: 'institution-interfaces', groupDefault: 'Super',
      moduleNames: null, privilegeId: p, privilegeDescription: `P${p}`, granted: granted.has(`${schema}:${inst}:${user}:41:${p}`) ? 'S' : 'N' })), []]
  }
  // o motor de campos da `users` (POST): a interface não configurada no central falso = nada apertado
  if (/SELECT id FROM \S+\.tb_interface WHERE i18n_key = \? AND deleted = 'N' LIMIT 1/.test(s)) return [[], []]
  throw new Error(`SQL inesperado no teste: ${s}`)
}

const conn = { query: jest.fn() }
beforeEach(() => {
  jest.clearAllMocks()
  links = new Set(['1:2', '1:9', '7:30', '7:40', '8:40'])
  granted = new Set()
  cutover = true
  q.mockImplementation(async (sql: string, params?: any[]) => answer(sql, params))
  m(withAccessWrite).mockImplementation(async (fn: (c: unknown) => Promise<unknown>) => { if (!cutover) throw cutoverPendingError(); return fn(conn) })
  m(tw.setUserPrivileges).mockImplementation(async (_c, schema, inst, user, iface, ids: number[]) => {
    for (const k of [...granted]) if (k.startsWith(`${schema}:${inst}:${user}:${iface}:`)) granted.delete(k)
    for (const p of ids) granted.add(`${schema}:${inst}:${user}:${iface}:${p}`)
  })
})
const writes = () => m(tw.setUserPrivileges).mock.calls.map(c => c.slice(1))

describe('D-PV58 — todo verbo leva o VISUALIZAR (regra ÚNICA da escrita da concessão)', () => {
  it('verbo sem VISUALIZAR → o VISUALIZAR entra; lista vazia = sem a tela (D-PV59); com ele, nada muda; repetido sai', () => {
    const cat = new Set([1, A, V])
    expect(withVisualizar([A], cat)).toEqual([A, V])
    expect(withVisualizar([], cat)).toEqual([])
    expect(withVisualizar([V, A], cat)).toEqual([V, A])
    expect(withVisualizar([A, A], cat)).toEqual([A, V])
  })
  it('interface sem VISUALIZAR no catálogo: nada a levar', () => expect(withVisualizar([3], new Set([3]))).toEqual([3]))
  it('o salvar grava a lista JÁ com o VISUALIZAR, pela procedure, dentro de withAccessWrite', async () => {
    await saveUserPrivileges(ACME_ADMIN, 40, 10, [T], null)
    expect(writes()).toEqual([['setes_acme', 7, 40, 10, [T, V]]])
    expect(m(tw.setUserPrivileges).mock.calls[0][0]).toBe(conn)
  })
  it('sem o fato da janela → 409, nada gravado', async () => {
    cutover = false
    expect((await saveUserPrivileges(ACME_ADMIN, 40, 10, [T], null).catch(e => e)).code).toBe('ACCESS_WRITE_CUTOVER_PENDING')
    expect(granted.size).toBe(0)
  })
})

describe('alvo, vínculo e catálogo (users.test — privilégios)', () => {
  it('super informa o estabelecimento alvo (schema resolvido na central); sem ele → 400 por campo; inexistente → 404', async () => {
    await saveUserPrivileges(SUPER, 40, 10, [V], 8)
    expect(writes()).toEqual([['setes_acme', 8, 40, 10, [V]]])
    expect((await saveUserPrivileges(SUPER, 40, 10, [V], null).catch(e => e)).fields[0].field).toBe('institutionId')
    expect((await saveUserPrivileges(SUPER, 40, 10, [V], 99).catch(e => e)).statusCode).toBe(404)
  })
  it('admin do cliente é FORÇADO ao próprio estabelecimento/schema', async () => {
    await saveUserPrivileges(ACME_ADMIN, 40, 10, [V], 8)
    expect(writes()).toEqual([['setes_acme', 7, 40, 10, [V]]])
  })
  it('usuário sem vínculo com o alvo → 400; usuário inexistente → 404 — nada gravado', async () => {
    expect((await saveUserPrivileges(ACME_ADMIN, 9, 10, [V], null).catch(e => e)).statusCode).toBe(400)
    expect((await saveUserPrivileges(ACME_ADMIN, 77, 10, [V], null).catch(e => e)).statusCode).toBe(404)
    expect(writes()).toEqual([])
  })
  it('só privilégios do catálogo da interface (fora → 400 no campo); interface inexistente/excluída → 400', async () => {
    const e = await saveUserPrivileges(ACME_ADMIN, 40, 10, [V, 99], null).catch(x => x)
    expect([e.statusCode, e.fields[0].message]).toEqual([400, 'Fora do catálogo da interface: 99'])
    expect((await saveUserPrivileges(ACME_ADMIN, 40, 999, [V], null).catch(x => x)).statusCode).toBe(400)
    expect(writes()).toEqual([])
  })
})

describe('D-PV5 — telas do perfil admin não se concedem nem se listam', () => {
  it('a lista exclui users e establishment (e a delegável) pelo parâmetro da lista nomeada', async () => {
    const rows = await fetchUserPrivileges(ACME_ADMIN, 40, null)
    expect(rows.map(r => r.i18nKey)).toEqual(['customers', 'modules', 'report'])
    const call = q.mock.calls.find(c => /tb_institution_has_interface ihi/.test(String(c[0])))!
    expect(call[1][3]).toEqual([...ADMIN_PROFILE_INTERFACE_KEYS, ...DELEGABLE_SUPER_INTERFACES])
  })
  it('gravar users ou establishment → 400 PRIVILEGE_ADMIN_PROFILE; a tela Módulos (D-GE20) segue concedível', async () => {
    for (const id of [11, 12]) expect((await saveUserPrivileges(ACME_ADMIN, 40, id, [V], null).catch(e => e)).code).toBe('PRIVILEGE_ADMIN_PROFILE')
    await saveUserPrivileges(ACME_ADMIN, 40, 13, [A], null)
    expect(writes()).toEqual([['setes_acme', 7, 40, 13, [A, V]]])
  })
})

describe('D-PV11 — a tela do Super delegável: só o Super libera, e só para usuário da Setes', () => {
  it('a listagem do SUPER para usuário da Setes acrescenta a delegável; para outro estabelecimento, não; o admin da Setes não a vê', async () => {
    expect((await fetchUserPrivileges(SUPER, 9, 1)).map(r => r.i18nKey)).toContain('institution-interfaces')
    expect((await fetchUserPrivileges(SUPER, 40, 7)).map(r => r.i18nKey)).not.toContain('institution-interfaces')
    expect((await fetchUserPrivileges(SETES_ADMIN, 9, null)).map(r => r.i18nKey)).not.toContain('institution-interfaces')
  })
  it('gravar a delegável: admin da Setes → 403; super para outro estabelecimento → 403; super para a Setes → grava', async () => {
    expect((await saveUserPrivileges(SETES_ADMIN, 9, 41, [V], null).catch(e => e)).code).toBe('SUPER_DELEGATION_SUPER_ONLY')
    expect((await saveUserPrivileges(SUPER, 40, 41, [V], 7).catch(e => e)).code).toBe('SUPER_DELEGATION_SUPER_ONLY')
    expect(writes()).toEqual([])
    await saveUserPrivileges(SUPER, 9, 41, [A], 1)
    expect(writes()).toEqual([['setes_setes', 1, 9, 41, [A, V]]])
  })
  it('gate socrático: a delegável EXCLUÍDA do catálogo (o Super "desligou") → 400, nada gravado — a trava não é pulada', async () => {
    for (const s of [SETES_ADMIN, SUPER]) expect((await saveUserPrivileges(s, 9, 43, [V], 1).catch(e => e)).statusCode).toBe(400)
    expect(writes()).toEqual([])
  })
})

describe('T3 (D-GE3) — a concessão é da institution ALVO (matriz e filial no mesmo schema)', () => {
  it('a matriz vê o que foi concedido NELA; a filial, nada — a institution vai ao SQL como parâmetro', async () => {
    granted = new Set([`setes_acme:7:40:10:${T}`, `setes_acme:7:40:10:${V}`])
    const matriz = await fetchUserPrivileges(SUPER, 40, 7)
    expect(matriz.find(r => r.interfaceId === 10)!.privileges.filter(p => p.granted === 'S').map(p => p.privilegeId).sort()).toEqual([V, T])
    const filial = await fetchUserPrivileges(SUPER, 40, 8)
    expect(filial.flatMap(r => r.privileges).filter(p => p.granted === 'S')).toEqual([])
  })
  it('conceder (e revogar tudo) na filial grava só a filial — a matriz fica como estava', async () => {
    granted = new Set([`setes_acme:7:40:10:${V}`])
    await saveUserPrivileges(SUPER, 40, 10, [A], 8)
    await saveUserPrivileges(SUPER, 40, 10, [], 8)
    expect(writes()).toEqual([['setes_acme', 8, 40, 10, [A, V]], ['setes_acme', 8, 40, 10, []]])
    expect([...granted]).toEqual([`setes_acme:7:40:10:${V}`])
  })
  it('cerca: todo SQL do código que toca tb_user_has_privilege nomeia a institution da concessão', () => {
    const root = path.join(__dirname, '..')
    // o código do serviço: fora dos testes (`__tests__` e as cercas `*.test.ts` de `src/fence/`, que citam a tabela nos gatilhos da 091)
    const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory()
      ? (e.name === '__tests__' ? [] : walk(path.join(d, e.name))) : /\.ts$/.test(e.name) && !/\.test\.ts$/.test(e.name) ? [path.join(d, e.name)] : [])
    // sem as linhas de comentário (como a cerca da licença): uma crase de comentário desemparelha o recorte por crase (AUTH.E2.P7, mudança 10)
    const code = (f: string) => fs.readFileSync(f, 'utf8').split(/\r?\n/).filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n')
    const hits = walk(root).flatMap(f => [...code(f).matchAll(/`[^`]*tb_user_has_privilege[^`]*`/g)].map(x => [path.relative(root, f), x[0]]))
    expect(hits.length).toBeGreaterThan(0)
    // auth-api:AUTH.E2.P5: o TEXTO das views (`src/access-views/`, crases escapadas — o recorte por crase não o lê) é conferido renderizado:
    // a `vw_user_access` amarra a concessão à institution do ALCANCE (a linha da 076)
    for (const [f, sql] of hits.filter(([f]) => !f.startsWith(`access-views${path.sep}`))) {
      expect([f, /uhp\.tb_institution_id = \?/.test(sql)]).toEqual([f, true])
    }
    const access = tenantViewStatements({ central: 'setes_central' }).join('\n')
    expect(access).toContain('AND g.`tb_institution_id` = r.`tb_institution_id`')
  })
})

describe('adversarial-pv11-gate — (2) auto-concessão pelo cadastro de privilégios (rota PUT /v1/users/:id/privileges)', () => {
  const SESSIONS: Record<string, object> = {
    SUPER: { institutionId: 1, userId: 1, schemaName: 'setes_setes', profile: 'super', vendor: true },
    SETES_ADMIN: { institutionId: 1, userId: 2, schemaName: 'setes_setes', profile: 'admin', vendor: true },
    OTHER_ADMIN: { institutionId: 7, userId: 30, schemaName: 'setes_acme', profile: 'admin', vendor: false },
  }
  const app = express()
  app.use(express.json())
  app.use((req: Request, _res: Response, next: NextFunction) => { const s = SESSIONS[String(req.headers.authorization)]; if (s) req.institution = s as any; next() })
  app.use('/v1/users', adminGuard, usersRoutes)
  const variants = ['41', '41.0', '0x29', '+41', '%2041', '041', '4.1e1', '41%20']

  it('[RESISTIU] admin da Setes: toda grafia do id da delegável → 403 SUPER_DELEGATION_SUPER_ONLY (ou 400), nada escrito', async () => {
    for (const v of variants) {
      for (const body of [{ privilegeIds: [V, A] }, { privilegeIds: [V, A], institutionId: 1 }, { privilegeIds: [V, A], institutionId: 7 }]) {
        const r = await request(app).put(`/v1/users/2/privileges/${v}`).set('Authorization', 'SETES_ADMIN').send(body)
        expect([v, [400, 403].includes(r.status)]).toEqual([v, true])
        if (r.status === 403) expect(r.body.code).toBe('SUPER_DELEGATION_SUPER_ONLY')
      }
    }
    expect(writes()).toEqual([])
  })
  it('[RESISTIU] a linha SOFT-DELETADA com a chave delegável (pré-concessão que reviveria) → recusada, nada escrito', async () => {
    for (const who of ['SETES_ADMIN', 'SUPER']) {
      expect([400, 403]).toContain((await request(app).put('/v1/users/2/privileges/43').set('Authorization', who).send({ privilegeIds: [V, A], institutionId: 1 })).status)
    }
    expect(writes()).toEqual([])
  })
  it('[RESISTIU] admin da Setes não concede a OUTRO usuário da Setes, nem REVOGA a liberação que o Super deu', async () => {
    for (const privilegeIds of [[V, A], []]) {
      const r = await request(app).put('/v1/users/9/privileges/41').set('Authorization', 'SETES_ADMIN').send({ privilegeIds })
      expect([r.status, r.body.code]).toEqual([403, 'SUPER_DELEGATION_SUPER_ONLY'])
    }
    expect(writes()).toEqual([])
  })
  it('[RESISTIU] admin de OUTRO cliente: o institutionId do corpo é ignorado (alvo forçado ao JWT) → 403', async () => {
    const r = await request(app).put('/v1/users/30/privileges/41').set('Authorization', 'OTHER_ADMIN').send({ privilegeIds: [V], institutionId: 1 })
    expect([r.status, r.body.code]).toEqual([403, 'SUPER_DELEGATION_SUPER_ONLY'])
    expect(writes()).toEqual([])
  })
  it('[RESISTIU] o próprio Super só libera para usuário da Setes (alvo 7 → 403); para a Setes grava', async () => {
    const r7 = await request(app).put('/v1/users/30/privileges/41').set('Authorization', 'SUPER').send({ privilegeIds: [V], institutionId: 7 })
    expect([r7.status, r7.body.code]).toEqual([403, 'SUPER_DELEGATION_SUPER_ONLY'])
    expect(writes()).toEqual([])
    const r1 = await request(app).put('/v1/users/9/privileges/41').set('Authorization', 'SUPER').send({ privilegeIds: [V, A], institutionId: 1 })
    expect(r1.status).toBe(200)
    expect(writes().length).toBe(1)
  })
  it('[RESISTIU] admin da Setes não se promove a super: PUT /:id/institutions é só do Super; o POST com kind super → 400', async () => {
    expect((await request(app).put('/v1/users/2/institutions').set('Authorization', 'SETES_ADMIN').send({ links: [{ institutionId: 1, kind: 'super' }] })).status).toBe(403)
    expect((await request(app).post('/v1/users').set('Authorization', 'SETES_ADMIN').send({ email: 'x@x.com', kind: 'super' })).status).toBe(400)
  })
})
