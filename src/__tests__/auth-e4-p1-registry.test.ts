/// <reference types="jest" />
// auth-api:AUTH.E4.P1 (PM-33, SETES-APP#40), T1: o cadastro de telas grava a marca "tela só da Setes" (`vendor_only` 'S'/'N', NOT NULL sem
// DEFAULT, script central 89 do setes-api:MENU.E3.P6). Criar pede a marca (sem ela, 400 antes de tocar o banco); alterar a muda só quando
// ela vem; a lista e a leitura a mostram; tela do menu que o código usa não vira tela da Setes. Ficha:
// Vault/projetos/auth-api/SUBJECT/AUTH/ficha-auth-e4-p1-marca-vendor-only.md (§6 mudança 2).
jest.mock('../registry/registry.repository')
jest.mock('../access-write/with-access-write', () => ({
  ...jest.requireActual('../access-write/with-access-write'),
  withAccessWrite: jest.fn(),
}))
jest.mock('../field-config', () => ({ assertClientRequired: jest.fn() }))

import express from 'express'
import request from 'supertest'
import * as repo from '../registry/registry.repository'
import { withAccessWrite } from '../access-write/with-access-write'
import { assertClientRequired } from '../field-config'
import { setRegistryDeclaration } from '../registry/declaration'
import interfacesRoutes, { getInterface, listInterfaces } from '../registry/interfaces'
import { interfaceCatalogViolations, isMenuScreen, InterfaceCatalogState } from '../registry/registry-guard'
import { TEST_DECLARATION as D } from './fixtures/registry-declaration'

const m = (f: unknown) => f as jest.Mock
const realRepo = jest.requireActual('../registry/registry.repository') as typeof repo

/** A tela 21 (`settlements`, usada pelo código) do central falso, com a marca do cliente. */
const SETTLEMENTS_ROW = { id: 21, groupDefault: 'Financeiro', i18nKey: 'settlements', description: 'Baixas', kind: 'T', vendorOnly: 'N', position: null }
const conn = {
  query: jest.fn(async (sql: string, params: unknown[] = []) => {
    const s = sql.replace(/\s+/g, ' ')
    if (/FROM \S+\.tb_interface i WHERE i\.id = \?/.test(s)) return [params[0] === 21 ? [SETTLEMENTS_ROW] : [], []]
    if (/FROM \S+\.tb_interface_has_privilege WHERE deleted = 'N' AND active = 'S' AND tb_interface_id IN/.test(s)) {
      return [[1, 2, 3, 6, 8, 11].map(p => ({ interfaceId: 21, privilegeId: p })), []]
    }
    if (/AS hasConfigOrField/.test(s)) return [[{ hasConfigOrField: 1 }], []]
    if (/SELECT id, deleted FROM \S+\.tb_interface WHERE i18n_key = \?/.test(s)) return [[], []]
    throw new Error(`SQL inesperado no teste: ${s}`)
  }),
}

const SUPER = { institutionId: 1, userId: 1, schemaName: 'setes_setes', profile: 'super', vendor: true }
const app = express()
app.use(express.json())
app.use((req, _res, next) => { (req as any).institution = SUPER; next() })
app.use('/v1/interfaces', interfacesRoutes)

beforeEach(() => {
  jest.clearAllMocks()
  m(withAccessWrite).mockImplementation(async (fn: (c: unknown) => unknown) => fn(conn))
  m(repo.insertInterface).mockResolvedValue(90)
  setRegistryDeclaration(D)
})
afterAll(() => setRegistryDeclaration(null))

describe('T1 — criar tela pede a marca', () => {
  it('(c) POST sem vendorOnly → 400 com o campo vendorOnly, antes do motor de campos e da transação', async () => {
    const r = await request(app).post('/v1/interfaces').send({ description: 'Vale-presente', i18nKey: 'gift-cards', kind: 'T', privilegeIds: [6] })
    expect(r.status).toBe(400)
    expect(r.body.code).toBe('VALIDATION_FAILED')
    expect((r.body.fields as { field: string }[]).map(f => f.field)).toContain('vendorOnly')
    expect(assertClientRequired).not.toHaveBeenCalled()
    expect(withAccessWrite).not.toHaveBeenCalled()
  })

  it("(c) POST com vendorOnly fora de 'S'/'N' → 400 com o campo vendorOnly", async () => {
    const r = await request(app).post('/v1/interfaces').send({ description: 'x', i18nKey: 'gift-cards', vendorOnly: 'X', privilegeIds: [6] })
    expect([r.status, (r.body.fields as { field: string }[]).map(f => f.field)]).toEqual([400, ['vendorOnly']])
  })

  it("(d) POST com vendorOnly 'S' → o repositório recebe a marca", async () => {
    const r = await request(app).post('/v1/interfaces').send({ description: 'Painel da casa', i18nKey: 'house-panel', kind: 'T', vendorOnly: 'S', privilegeIds: [6] })
    expect(r.status).toBe(201)
    expect(m(repo.insertInterface).mock.calls[0][1]).toMatchObject({ i18nKey: 'house-panel', vendorOnly: 'S' })
  })

  it('(d) o INSERT do repositório grava a coluna vendor_only com o valor dado', async () => {
    const q = jest.fn(async (sql: string) => (/MAX\(id\)/.test(sql) ? [[{ nextId: 90 }], []] : [{}, []]))
    await realRepo.insertInterface({ query: q } as any, { description: 'x', i18nKey: 'house-panel', kind: 'T', vendorOnly: 'S' })
    const [sql, params] = q.mock.calls[1] as unknown as [string, unknown[]]
    expect(sql).toMatch(/\(id, group_default, i18n_key, description, kind, vendor_only, `position`, created_at, updated_at\)/)
    expect(params[5]).toBe('S')
  })
})

describe('T1 — alterar muda a marca só quando ela vem', () => {
  it('(e) PUT sem vendorOnly → o repositório recebe a alteração sem a marca (fica a que está)', async () => {
    const r = await request(app).put('/v1/interfaces/21').send({ description: 'Baixas', i18nKey: 'settlements', groupDefault: 'Financeiro', kind: 'T', privilegeIds: [1, 2, 3, 6, 8, 11] })
    expect(r.status).toBe(200)
    expect(m(repo.updateInterface).mock.calls[0][2].vendorOnly).toBeUndefined()
  })

  it("(e) PUT com vendorOnly 'N' → a marca vai ao repositório", async () => {
    const r = await request(app).put('/v1/interfaces/21').send({ description: 'Baixas', i18nKey: 'settlements', groupDefault: 'Financeiro', kind: 'T', vendorOnly: 'N', privilegeIds: [1, 2, 3, 6, 8, 11] })
    expect(r.status).toBe(200)
    expect(m(repo.updateInterface).mock.calls[0][2]).toMatchObject({ vendorOnly: 'N' })
  })

  it('(e) o UPDATE do repositório usa COALESCE: sem a marca, o banco mantém a que está', async () => {
    const q = jest.fn(async () => [{}, []])
    await realRepo.updateInterface({ query: q } as any, 21, { description: 'Baixas', kind: 'T' })
    const [sql, params] = q.mock.calls[0] as unknown as [string, unknown[]]
    expect(sql).toMatch(/vendor_only = COALESCE\(\?, vendor_only\)/)
    expect(params[4]).toBeNull()
  })
})

describe('T1 — a guarda olha a marca, não o nome do grupo', () => {
  const settlements: InterfaceCatalogState = {
    i18nKey: 'settlements', kind: 'T', groupDefault: 'Financeiro', vendorOnly: 'N', privilegeIds: [1, 2, 3, 6, 8, 11], configurable: true,
  }

  it('tela do menu do cliente = T com a marca N, qualquer que seja o grupo', () => {
    expect([isMenuScreen('T', 'N'), isMenuScreen('T', null), isMenuScreen('t', 'n')]).toEqual([true, true, true])
    expect([isMenuScreen('T', 'S'), isMenuScreen('R', 'N'), isMenuScreen('T', 's')]).toEqual([false, false, false])
  })

  it("(f) tela do menu que o código usa não vira tela da Setes (vendorOnly 'S') → INTERFACE_KEY_IN_USE no campo vendorOnly", () => {
    expect(interfaceCatalogViolations(settlements, { ...settlements, vendorOnly: 'S' }, D).map(x => `${x.code}:${x.field}`))
      .toEqual(['INTERFACE_KEY_IN_USE:vendorOnly'])
  })

  it('(f) trocar só o grupo padrão da tela usada pelo código (até para "Super") passa: o grupo é só rótulo', () => {
    expect(interfaceCatalogViolations(settlements, { ...settlements, groupDefault: 'Super' }, D)).toEqual([])
  })

  it('(f) o PUT que marca a tela usada pelo código como da Setes é recusado com 409 e nada gravado', async () => {
    const r = await request(app).put('/v1/interfaces/21').send({ description: 'Baixas', i18nKey: 'settlements', groupDefault: 'Financeiro', kind: 'T', vendorOnly: 'S', privilegeIds: [1, 2, 3, 6, 8, 11] })
    expect([r.status, r.body.code]).toEqual([409, 'INTERFACE_KEY_IN_USE'])
    expect(repo.updateInterface).not.toHaveBeenCalled()
  })
})

describe('T1 — a lista e a leitura mostram a marca', () => {
  it('(g) getInterface e listInterfaces leem vendor_only AS vendorOnly', async () => {
    const q = { query: jest.fn(async (sql: string) => {
      if (/COUNT\(\*\)/.test(sql)) return [[{ total: 1 }], []]
      if (/tb_interface_has_privilege/.test(sql)) return [[], []]
      return [[SETTLEMENTS_ROW], []]
    }) }
    const one = await getInterface(21, q as any)
    expect(one?.vendorOnly).toBe('N')
    await listInterfaces({ filter: null, pageSize: 10, offset: 0, criteria: { sql: '', params: [] } } as any, q as any)
    const selects = q.query.mock.calls.map(c => String(c[0])).filter(s => /SELECT i\.id/.test(s))
    expect(selects).toHaveLength(2)
    for (const s of selects) expect(s).toMatch(/i\.vendor_only AS vendorOnly/)
  })
})
