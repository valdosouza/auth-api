/// <reference types="jest" />
// auth-api:AUTH.E2.P4, mudança 6 da ficha: o REGISTRO (privilégios e interfaces). Unitários NOVOS (o setes-api não os tem além da guarda):
// o serviço com o repositório de escritor simulado — a declaração vem antes de tudo (503), o salvar passa pelo motor de campos e pela
// guarda, a escrita fica dentro de UMA `withAccessWrite` (o `syncInterfacePrivileges` na mesma transação do `tb_interface`), e sem par
// CONFIGURAR por config (D-AU29 — o que `setes-api interfaces-config-configurar-pair.test.ts` afirmava deixa de valer).
// Porto da parte de privilégios e interfaces de `setes-api src/__tests__/search-criteria-onda2.test.ts` @ aa94dc0.
// (O bloco "(2) auto-concessão pelo cadastro de privilégios" de `adversarial-pv11-gate.test.ts` é da rota `PUT /users/:id/privileges` —
// porta na mudança 10, quando ela existe.)
jest.mock('../registry/registry.repository')
jest.mock('../access-write/with-access-write', () => ({
  ...jest.requireActual('../access-write/with-access-write'),
  withAccessWrite: jest.fn(),
}))
jest.mock('../field-config', () => ({ assertClientRequired: jest.fn() }))

import express from 'express'
import request from 'supertest'
import * as repo from '../registry/registry.repository'
import { withAccessWrite, cutoverPendingError } from '../access-write/with-access-write'
import { assertClientRequired } from '../field-config'
import { setRegistryDeclaration } from '../registry/declaration'
import { HttpError } from '../http/errors'
import privilegesRoutes, { createPrivilege, editPrivilege, removePrivilege, PRIVILEGE_SEARCH_CRITERIA, listPrivileges } from '../registry/privileges'
import interfacesRoutes, { createInterface, editInterface, removeInterface, INTERFACE_SEARCH_CRITERIA, listInterfaces } from '../registry/interfaces'
import { compileCriteria, publicCriteria } from '../list'
import { TEST_DECLARATION } from './fixtures/registry-declaration'

const m = (f: unknown) => f as jest.Mock

/** O central falso que a conexão da transação lê: interfaces, pares, privilégios e o "tem config/campo". */
interface FakeCentral {
  interfaces: { id: number; i18nKey: string | null; kind: string; groupDefault: string; description: string; deleted?: boolean }[]
  pairs: [number, number][]
  privileges: { id: number; description: string; deleted?: boolean }[]
  configurable: number[]
}
let central: FakeCentral
const conn = { query: jest.fn() }

function answer(sql: string, params: unknown[] = []): [unknown[], unknown[]] {
  const s = sql.replace(/\s+/g, ' ')
  if (/FROM \S+\.tb_interface i WHERE i\.id = \?/.test(s)) {
    const r = central.interfaces.find(i => i.id === params[0] && !i.deleted)
    return [r ? [{ id: r.id, groupDefault: r.groupDefault, i18nKey: r.i18nKey, description: r.description, kind: r.kind, position: null }] : [], []]
  }
  if (/FROM \S+\.tb_interface_has_privilege WHERE deleted = 'N' AND active = 'S' AND tb_interface_id IN/.test(s)) {
    const ids = params[0] as number[]
    return [central.pairs.filter(([i]) => ids.includes(i)).map(([i, p]) => ({ interfaceId: i, privilegeId: p })), []]
  }
  if (/AS hasConfigOrField/.test(s)) return [[{ hasConfigOrField: central.configurable.includes(params[0] as number) ? 1 : 0 }], []]
  if (/SELECT id, deleted FROM \S+\.tb_interface WHERE i18n_key = \?/.test(s)) {
    const k = String(params[0]).toLowerCase().trimEnd()
    return [central.interfaces.filter(i => (i.i18nKey ?? '').toLowerCase().trimEnd() === k).map(i => ({ id: i.id, deleted: i.deleted ? 'S' : 'N' })), []]
  }
  if (/SELECT id, description FROM \S+\.tb_privilege WHERE id = \?/.test(s)) {
    const r = central.privileges.find(p => p.id === params[0] && !p.deleted)
    return [r ? [{ id: r.id, description: r.description }] : [], []]
  }
  if (/SELECT id, deleted FROM \S+\.tb_privilege WHERE description = \?/.test(s)) {
    const k = String(params[0]).toLowerCase().trimEnd()
    return [central.privileges.filter(p => p.description.toLowerCase().trimEnd() === k).map(p => ({ id: p.id, deleted: p.deleted ? 'S' : 'N' })), []]
  }
  throw new Error(`SQL inesperado no teste: ${s}`)
}

beforeEach(() => {
  jest.clearAllMocks()
  central = {
    interfaces: [
      { id: 21, i18nKey: 'settlements', kind: 'T', groupDefault: 'Financeiro', description: 'Baixas' },
      { id: 70, i18nKey: 'legacy-report', kind: 'T', groupDefault: 'Cadastros', description: 'Relatório' },
      { id: 71, i18nKey: 'old-screen', kind: 'T', groupDefault: 'Cadastros', description: 'Velha', deleted: true },
    ],
    pairs: [[21, 1], [21, 2], [21, 3], [21, 6], [21, 8], [21, 11], [70, 6], [70, 11]],
    privileges: [
      { id: 1, description: 'INSERIR' }, { id: 2, description: 'ALTERAR' }, { id: 5, description: 'FATURAR' },
      { id: 13, description: 'ARQUIVAR' }, { id: 14, description: 'AUTORIZAR', deleted: true },
    ],
    configurable: [70],
  }
  conn.query.mockImplementation(async (sql: string, params?: unknown[]) => answer(sql, params))
  m(withAccessWrite).mockImplementation(async (fn: (c: unknown) => unknown) => fn(conn))
  m(repo.insertInterface).mockResolvedValue(90)
  m(repo.insertPrivilege).mockResolvedValue(15)
  setRegistryDeclaration(TEST_DECLARATION)
})
afterAll(() => setRegistryDeclaration(null))

// declaração VAZIA (sem par operado nem chave de rota) = 503 — AUTH.E2.P6 (o `null` passa a voltar ao arquivo de contrato)
const EMPTY_DECLARATION = { consumed: [], reserved: [], appRouteKeys: [] }

describe('declaração vazia: 503 antes de qualquer leitura ou escrita', () => {
  it.each([
    ['createInterface', () => createInterface({ vendorOnly: 'N', description: 'x', i18nKey: 'gift-cards' }, [6])],
    ['editInterface', () => editInterface(21, { description: 'x', i18nKey: 'settlements' }, [1, 2, 3, 6, 8])],
    ['removeInterface', () => removeInterface(70)],
    ['createPrivilege', () => createPrivilege('APROVAR')],
    ['editPrivilege', () => editPrivilege(13, 'ARQUIVO')],
    ['removePrivilege', () => removePrivilege(13)],
  ])('%s', async (_n, run) => {
    setRegistryDeclaration(EMPTY_DECLARATION)
    await expect(run()).rejects.toMatchObject({ statusCode: 503, code: 'REGISTRY_DECLARATION_MISSING' })
    expect(withAccessWrite).not.toHaveBeenCalled()
    expect(conn.query).not.toHaveBeenCalled()
  })

  it('sem injeção, o escritor lê o arquivo de contrato (D-AU38) e escreve — não é 503', async () => {
    setRegistryDeclaration(null)
    await expect(createPrivilege('APROVAR')).resolves.toEqual({ id: 15 })
    expect(withAccessWrite).toHaveBeenCalledTimes(1)
  })
})

describe('interfaces', () => {
  it('criar: a interface e os pares na MESMA transação (uma withAccessWrite, a mesma conexão)', async () => {
    await expect(createInterface({ vendorOnly: 'N', description: 'Vale-presente', i18nKey: 'gift-cards', kind: 'T' }, [6, 1])).resolves.toEqual({ id: 90 })
    expect(withAccessWrite).toHaveBeenCalledTimes(1)
    expect(m(repo.insertInterface).mock.calls[0][0]).toBe(conn)
    expect(repo.syncInterfacePrivileges).toHaveBeenCalledWith(conn, 90, [6, 1])
  })

  it('criar tela sem VISUALIZAR → 409 e nada escrito', async () => {
    await expect(createInterface({ vendorOnly: 'N', description: 'x', i18nKey: 'gift-cards', kind: 'T' }, [1]))
      .rejects.toMatchObject({ statusCode: 409, code: 'CATALOG_PAIR_IN_USE' })
    expect(repo.insertInterface).not.toHaveBeenCalled()
  })

  it('a falha no meio do sincronismo dos pares sobe (a transação de quem chama desfaz o tb_interface)', async () => {
    m(repo.syncInterfacePrivileges).mockRejectedValueOnce(new Error('falha no meio'))
    await expect(createInterface({ vendorOnly: 'N', description: 'x', i18nKey: 'gift-cards' }, [6])).rejects.toThrow('falha no meio')
    expect(repo.insertInterface).toHaveBeenCalled()
  })

  it('editar tirando o ALTERAR de Baixas → 409 nomeando o consumidor; nada escrito', async () => {
    await expect(editInterface(21, { description: 'Baixas', i18nKey: 'settlements', kind: 'T', groupDefault: 'Financeiro' }, [1, 3, 6, 8, 11]))
      .rejects.toMatchObject({ statusCode: 409, code: 'CATALOG_PAIR_IN_USE' })
    expect(repo.updateInterface).not.toHaveBeenCalled()
    expect(repo.syncInterfacePrivileges).not.toHaveBeenCalled()
  })

  it('D-AU29: tirar o CONFIGURAR de uma interface COM config passa (o par não é mais exigido por config/campo)', async () => {
    await editInterface(70, { description: 'Relatório', i18nKey: 'legacy-report', kind: 'T', groupDefault: 'Cadastros' }, [6])
    expect(repo.updateInterface).toHaveBeenCalledWith(conn, 70, expect.objectContaining({ i18nKey: 'legacy-report' }))
    expect(repo.syncInterfacePrivileges).toHaveBeenCalledWith(conn, 70, [6])
  })

  it('…mas a chave dela segue presa (D-PV42: as configs são da chave) — excluir recusa', async () => {
    await expect(removeInterface(70)).rejects.toMatchObject({ statusCode: 409, code: 'INTERFACE_KEY_IN_USE' })
    expect(repo.deleteInterface).not.toHaveBeenCalled()
  })

  it('chave repetida de outra VIVA → 409 INTERFACE_KEY_IN_USE; de uma EXCLUÍDA → 409 INTERFACE_KEY_RETIRED', async () => {
    await expect(createInterface({ vendorOnly: 'N', description: 'x', i18nKey: 'Legacy-Report' as string }, [6])).rejects.toMatchObject({ code: 'INTERFACE_KEY_IN_USE' })
    await expect(createInterface({ vendorOnly: 'N', description: 'x', i18nKey: 'old-screen' }, [6])).rejects.toMatchObject({ code: 'INTERFACE_KEY_RETIRED' })
    expect(repo.insertInterface).not.toHaveBeenCalled()
  })

  it('a CORRIDA: 1062 do UNIQUE da chave → 409; 1213 → refaz a transação inteira', async () => {
    m(repo.insertInterface).mockRejectedValueOnce(Object.assign(new Error("Duplicate entry 'x' for key 'uq_interface_i18n_key_live'"), { errno: 1062 }))
    await expect(createInterface({ vendorOnly: 'N', description: 'x', i18nKey: 'gift-cards' }, [6])).rejects.toMatchObject({ statusCode: 409, code: 'INTERFACE_KEY_IN_USE' })
    m(repo.insertInterface).mockRejectedValueOnce(Object.assign(new Error('Deadlock'), { errno: 1213 }))
    await expect(createInterface({ vendorOnly: 'N', description: 'x', i18nKey: 'gift-cards' }, [6])).resolves.toEqual({ id: 90 })
    expect(withAccessWrite).toHaveBeenCalledTimes(3)
  })

  it('sem o fato da janela: o 409 de withAccessWrite sobe e nada é escrito', async () => {
    m(withAccessWrite).mockRejectedValue(cutoverPendingError())
    await expect(createInterface({ vendorOnly: 'N', description: 'x', i18nKey: 'gift-cards' }, [6])).rejects.toMatchObject({ statusCode: 409, code: 'ACCESS_WRITE_CUTOVER_PENDING' })
    expect(repo.insertInterface).not.toHaveBeenCalled()
  })

  it('editar ou excluir o que não existe → 404', async () => {
    await expect(editInterface(999, { description: 'x' }, [])).rejects.toMatchObject({ statusCode: 404 })
    await expect(removeInterface(71)).rejects.toMatchObject({ statusCode: 404 })
  })
})

describe('privilégios', () => {
  it('criar com nome livre grava na transação', async () => {
    await expect(createPrivilege('APROVAR')).resolves.toEqual({ id: 15 })
    expect(repo.insertPrivilege).toHaveBeenCalledWith(conn, 'APROVAR')
  })

  it('nome de verbo consumido (qualquer caixa) → 409 PRIVILEGE_IN_USE sem abrir a transação', async () => {
    await expect(createPrivilege('faturar')).rejects.toMatchObject({ code: 'PRIVILEGE_IN_USE' })
    expect(withAccessWrite).not.toHaveBeenCalled()
  })

  it('nome de outra linha viva → PRIVILEGE_NAME_TAKEN; de uma excluída → PRIVILEGE_NAME_RETIRED', async () => {
    await expect(createPrivilege('arquivar')).rejects.toMatchObject({ code: 'PRIVILEGE_NAME_TAKEN' })
    await expect(createPrivilege('AUTORIZAR')).rejects.toMatchObject({ code: 'PRIVILEGE_NAME_RETIRED' })
    expect(repo.insertPrivilege).not.toHaveBeenCalled()
  })

  it('renomear um consumido recusa; renomear um livre grava; excluir um consumido recusa', async () => {
    await expect(editPrivilege(2, 'EDITAR')).rejects.toMatchObject({ code: 'PRIVILEGE_IN_USE' })
    await editPrivilege(13, 'ARQUIVO MORTO')
    expect(repo.updatePrivilege).toHaveBeenCalledWith(conn, 13, 'ARQUIVO MORTO')
    await expect(removePrivilege(2)).rejects.toMatchObject({ code: 'PRIVILEGE_IN_USE' })
    await removePrivilege(13)
    expect(repo.deletePrivilege).toHaveBeenCalledWith(conn, 13)
  })

  it('a CORRIDA do nome: 1062 do UNIQUE → 409 PRIVILEGE_NAME_TAKEN', async () => {
    m(repo.insertPrivilege).mockRejectedValueOnce(Object.assign(new Error("Duplicate entry 'X' for key 'uq_privilege_description'"), { errno: 1062 }))
    await expect(createPrivilege('APROVAR')).rejects.toMatchObject({ statusCode: 409, code: 'PRIVILEGE_NAME_TAKEN' })
  })
})

describe('as rotas: o motor de campos antes da escrita; o envelope da casa', () => {
  const SUPER = { institutionId: 1, userId: 1, schemaName: 'setes_setes', profile: 'super', vendor: true }
  const app = express()
  app.use(express.json())
  app.use((req, _res, next) => { (req as any).institution = SUPER; next() })
  app.use('/v1/privileges', privilegesRoutes)
  app.use('/v1/interfaces', interfacesRoutes)

  it('campo apertado pelo cliente vazio → 400 REQUIRED_FIELDS e nada escrito', async () => {
    m(assertClientRequired).mockRejectedValueOnce(new HttpError(400, 'Campos obrigatórios não preenchidos', [{ field: 'groupDefault', message: 'x' }], 'REQUIRED_FIELDS'))
    const r = await request(app).post('/v1/interfaces').send({ description: 'x', i18nKey: 'gift-cards', vendorOnly: 'N', privilegeIds: [6] })
    expect([r.status, r.body.code, r.body.fields]).toEqual([400, 'REQUIRED_FIELDS', [{ field: 'groupDefault', message: 'x' }]])
    expect(withAccessWrite).not.toHaveBeenCalled()
    expect(assertClientRequired).toHaveBeenCalledWith(SUPER, 'interfaces', expect.objectContaining({ i18nKey: 'gift-cards' }))
  })

  it('POST /v1/privileges grava e responde 201; com a declaração vazia, 503', async () => {
    const ok = await request(app).post('/v1/privileges').send({ description: 'APROVAR' })
    expect([ok.status, ok.body]).toEqual([201, { ok: true, data: { id: 15 } }])
    setRegistryDeclaration(EMPTY_DECLARATION)
    const no = await request(app).put('/v1/privileges/13').send({ description: 'X' })
    expect([no.status, no.body.code]).toEqual([503, 'REGISTRY_DECLARATION_MISSING'])
  })

  it('sem o fato da janela → 409 ACCESS_WRITE_CUTOVER_PENDING', async () => {
    m(withAccessWrite).mockRejectedValue(cutoverPendingError())
    const r = await request(app).delete('/v1/interfaces/70')
    expect([r.status, r.body.code]).toEqual([409, 'ACCESS_WRITE_CUTOVER_PENDING'])
  })

  it('DTO: chave fora da forma da rota → 400 VALIDATION_FAILED', async () => {
    const r = await request(app).post('/v1/interfaces').send({ description: 'x', i18nKey: 'Gift_Cards', vendorOnly: 'N' })
    expect([r.status, r.body.code]).toEqual([400, 'VALIDATION_FAILED'])
    expect(assertClientRequired).not.toHaveBeenCalled()
  })
})

describe.each([
  ['interfaces', INTERFACE_SEARCH_CRITERIA, 'i', (q: any, db: any) => listInterfaces(q, db)],
  ['privileges', PRIVILEGE_SEARCH_CRITERIA, '', (q: any, db: any) => listPrivileges(q, db)],
] as const)('porto search-criteria-onda2 — %s', (module, defs, _alias, run) => {
  const sampleFor = (d: any) => (d.kind === 'text' ? 'abc' : [d.options[0]])

  it('projeção pública sem expressão; labelKey do PRÓPRIO módulo; o critério de descrição é texto', () => {
    const pub = publicCriteria(defs)
    expect(pub).toHaveLength(defs.length)
    for (const p of pub) {
      expect(p).not.toHaveProperty('expr')
      expect(p.labelKey).toBe(`search.${module}.${p.key}`)
    }
    expect(defs.find(d => d.key === 'description')?.kind).toBe('text')
  })

  it('fragmento compilado DEPOIS do escopo, nos dois SELECTs, params na mesma ordem (D2)', async () => {
    const db = { query: jest.fn().mockResolvedValueOnce([[]]).mockResolvedValueOnce([[{ total: 0 }]]) }
    const criteria = compileCriteria(JSON.stringify(Object.fromEntries(defs.map(d => [d.key, sampleFor(d)]))), defs)
    expect(criteria.applied.sort()).toEqual(defs.map(d => d.key).sort())
    await run({ filter: '', page: 1, pageSize: 25, offset: 0, criteria }, db)
    const [pageSql, pageParams] = db.query.mock.calls[0]
    const [countSql, countParams] = db.query.mock.calls[1]
    expect(pageSql.indexOf(criteria.sql)).toBeGreaterThan(pageSql.indexOf('WHERE'))
    expect(countSql).toContain(criteria.sql)
    expect(countSql.startsWith('SELECT COUNT(*)')).toBe(true)
    expect(countParams).toEqual(pageParams.slice(0, countParams.length))
    expect(pageParams.slice(-2)).toEqual([25, 0])
    expect(pageParams.slice(-2 - criteria.params.length, -2)).toEqual(criteria.params)
  })

  it('sem critério = o MESMO SQL, só sem o fragmento', async () => {
    const db = { query: jest.fn().mockResolvedValue([[{ total: 0 }]]) }
    const withCriteria = compileCriteria(JSON.stringify(Object.fromEntries(defs.map(d => [d.key, sampleFor(d)]))), defs)
    await run({ filter: '', page: 1, pageSize: 25, offset: 0, criteria: withCriteria }, db)
    const [withSql] = db.query.mock.calls[0]
    db.query.mockClear()
    await run({ filter: '', page: 1, pageSize: 25, offset: 0, criteria: compileCriteria(undefined, defs) }, db)
    expect(withSql.replace(withCriteria.sql, '')).toBe(db.query.mock.calls[0][0])
  })
})
