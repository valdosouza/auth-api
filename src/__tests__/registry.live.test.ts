import 'dotenv/config'
import crypto from 'crypto'
import mysql, { Connection } from 'mysql2/promise'
import { AuthDbConfig } from '../db/config'
import { runMigrations } from '../db/migrations'
import { endPool, setPool } from '../db/connection'
import * as repo from '../registry/registry.repository'
import { setRegistryDeclaration } from '../registry/declaration'
import { createPrivilege, editPrivilege, removePrivilege } from '../registry/privileges'
import { createInterface, editInterface, removeInterface, fetchInterface } from '../registry/interfaces'
import type { InterfaceInput } from '../registry/interfaces'
import { TEST_DECLARATION } from './fixtures/registry-declaration'
import { writeCutoverFact } from '../test-setup/live-accounts'
import { ensureInterfaceVendorOnly } from './fixtures/interface-vendor-only'

/**
 * auth-api:AUTH.E2.P4, mudança 6 — o REGISTRO ao vivo, em DESCARTÁVEIS (nunca `setes_central` real): central falso
 * `auth_api_adv_p4r_<tag>_central` com a ESTRUTURA das 5 tabelas do catálogo (`CREATE TABLE … LIKE` — a coluna gerada e os UNIQUE do
 * script 77 vêm junto; nenhuma linha lida de lá) e o banco da casa `auth_api_adv_p4r_<tag>` pelas migrations. A conta administrativa da
 * suíte faz o papel do serviço (o GRANT por coluna da conta `auth_api` é conferido pelo `test:grants`) e, uma vez, o do ATO (grava o fato).
 * Prova: sem o fato, 409 e nada escrito; CRUD de privilégios e interfaces com a guarda e a declaração fixa; o UNIQUE do banco fecha a
 * corrida; a falha no meio de `syncInterfacePrivileges` desfaz o `tb_interface` (a mesma transação).
 */
jest.setTimeout(60_000)

const admin = { user: process.env.AUTH_LIVE_ADMIN_USER ?? '', password: process.env.AUTH_LIVE_ADMIN_PASSWORD ?? '' }
const host = process.env.DB_HOST ?? '127.0.0.1'
const port = Number(process.env.DB_PORT ?? 3306)
const tag = crypto.randomBytes(3).toString('hex')
const CENTRAL = `auth_api_adv_p4r_${tag}_central`
const AUTH = `auth_api_adv_p4r_${tag}`
const cfg = (database: string): AuthDbConfig => ({ host, port, user: admin.user, password: admin.password, database })
const TABLES = ['tb_interface', 'tb_privilege', 'tb_interface_has_privilege', 'tb_interface_has_config', 'tb_interface_has_field']
const VERBS = ['INSERIR', 'ALTERAR', 'EXCLUIR', 'IMPRIMIR', 'FATURAR', 'VISUALIZAR', 'CANCELAR', 'DESCONTO', 'TRANSMITIR', 'CATALOGAR',
  'CONFIGURAR', 'CONSULTAR']

let root: Connection
const savedEnv: Record<string, string | undefined> = {}
const rows = async (sql: string, params: unknown[] = []) => (await root.query<any[]>(sql, params))[0]
const C = (t: string) => `\`${CENTRAL}\`.\`${t}\``

beforeAll(async () => {
  if (!admin.user) throw new Error('AUTH_LIVE_ADMIN_USER ausente no .env')
  root = await mysql.createConnection({ host, port, user: admin.user, password: admin.password, dateStrings: true, charset: 'utf8mb4' })
  await root.query(`CREATE DATABASE \`${CENTRAL}\` CHARACTER SET utf8mb4`)
  for (const t of TABLES) await root.query(`CREATE TABLE ${C(t)} LIKE \`setes_central\`.\`${t}\``)   // só a ESTRUTURA
  await ensureInterfaceVendorOnly(root, CENTRAL)   // a forma final do script central 89 (auth-api:AUTH.E4.P1)
  await runMigrations(cfg(AUTH))
  const now = '2026-12-12 10:00:00'
  for (const [i, v] of VERBS.entries()) {
    await root.query(`INSERT INTO ${C('tb_privilege')} (id, description, created_at, updated_at, deleted) VALUES (?, ?, ?, ?, 'N')`, [i + 1, v, now, now])
  }
  await root.query(`INSERT INTO ${C('tb_interface')} (id, group_default, i18n_key, description, kind, vendor_only, created_at, updated_at, deleted) VALUES
    (21, 'Financeiro', 'settlements', 'Baixas', 'T', 'N', ?, ?, 'N'), (70, 'Cadastros', 'legacy-report', 'Relatório', 'T', 'N', ?, ?, 'N')`, [now, now, now, now])
  for (const [i, p] of [[21, 1], [21, 2], [21, 3], [21, 6], [21, 8], [70, 6]]) {
    await root.query(`INSERT INTO ${C('tb_interface_has_privilege')} (tb_interface_id, tb_privilege_id, active, created_at, updated_at, deleted)
      VALUES (?, ?, 'S', ?, ?, 'N')`, [i, p, now, now])
  }
  for (const [k, v] of Object.entries({
    DB_HOST: host, DB_PORT: String(port), DB_USER: admin.user, DB_PASSWORD: admin.password, AUTH_DB_NAME: AUTH, AUTH_CENTRAL_DB: CENTRAL, NODE_ENV: 'test',
  })) { savedEnv[k] = process.env[k]; process.env[k] = v }
  setPool(null)
  setRegistryDeclaration(TEST_DECLARATION)
})

afterAll(async () => {
  setRegistryDeclaration(null)
  await endPool()
  for (const [k, v] of Object.entries(savedEnv)) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
  for (const db of [AUTH, CENTRAL]) {
    if (!/^auth_api_adv_p4r_[0-9a-f]{6}(_central)?$/.test(db)) throw new Error(`recusa apagar ${db}`)
    await root.query(`DROP DATABASE IF EXISTS \`${db}\``)
  }
  await root.end()
})

describe('registro ao vivo no central falso', () => {
  it('sem o fato da janela: 409 ACCESS_WRITE_CUTOVER_PENDING e nada escrito', async () => {
    await expect(createPrivilege('APROVAR')).rejects.toMatchObject({ statusCode: 409, code: 'ACCESS_WRITE_CUTOVER_PENDING' })
    await expect(createInterface({ vendorOnly: 'N', description: 'Vale', i18nKey: 'gift-cards' }, [6])).rejects.toMatchObject({ code: 'ACCESS_WRITE_CUTOVER_PENDING' })
    expect(await rows(`SELECT id FROM ${C('tb_privilege')} WHERE id > 12`)).toEqual([])
    expect(await rows(`SELECT id FROM ${C('tb_interface')} WHERE i18n_key = 'gift-cards'`)).toEqual([])
    // o ATO (a conta administrativa) grava o fato — uma vez
    await writeCutoverFact(AUTH)   // o ATO — pela conta de migração (a 004)
  })

  it('privilégios: cria, renomeia, recusa o nome repetido e o consumido, exclui (soft)', async () => {
    const { id } = await createPrivilege('APROVAR')
    expect(id).toBe(13)
    await expect(createPrivilege('aprovar')).rejects.toMatchObject({ statusCode: 409, code: 'PRIVILEGE_NAME_TAKEN' })
    await expect(editPrivilege(5, 'FATURAMENTO')).rejects.toMatchObject({ code: 'PRIVILEGE_IN_USE' })
    await editPrivilege(13, 'APROVACAO')
    await removePrivilege(13)
    expect(await rows(`SELECT description, deleted FROM ${C('tb_privilege')} WHERE id = 13`)).toEqual([{ description: 'APROVACAO', deleted: 'S' }])
    await expect(createPrivilege('Aprovacao')).rejects.toMatchObject({ code: 'PRIVILEGE_NAME_RETIRED' })
  })

  it('o UNIQUE do banco fecha a corrida: o INSERT direto do repositório com o nome repetido falha 1062 e nada fica', async () => {
    const conn = await root
    await conn.beginTransaction()
    await expect(repo.insertPrivilege(conn as any, 'alterar')).rejects.toMatchObject({ errno: 1062 })
    await conn.rollback()
  })

  it('interfaces: cria com os pares, edita, a guarda recusa sem gravar, exclui a sem uso', async () => {
    const { id } = await createInterface({ vendorOnly: 'N', description: 'Vale-presente', i18nKey: 'gift-cards', kind: 'T', groupDefault: 'Cadastros' }, [6, 1])
    expect((await fetchInterface(id)).privilegeIds).toEqual([1, 6])
    await editInterface(id, { description: 'Vales', i18nKey: 'gift-cards', kind: 'T', groupDefault: 'Cadastros' }, [6])
    expect(await fetchInterface(id)).toMatchObject({ description: 'Vales', privilegeIds: [6] })
    const before = await rows(`SELECT * FROM ${C('tb_interface_has_privilege')} WHERE tb_interface_id = 21 ORDER BY tb_privilege_id`)
    await expect(editInterface(21, { description: 'Baixas', i18nKey: 'settlements', kind: 'T', groupDefault: 'Financeiro' }, [1, 3, 6, 8]))
      .rejects.toMatchObject({ statusCode: 409, code: 'CATALOG_PAIR_IN_USE' })
    expect(await rows(`SELECT * FROM ${C('tb_interface_has_privilege')} WHERE tb_interface_id = 21 ORDER BY tb_privilege_id`)).toEqual(before)
    await removeInterface(id)
    expect(await rows(`SELECT deleted FROM ${C('tb_interface')} WHERE id = ?`, [id])).toEqual([{ deleted: 'S' }])
    await expect(createInterface({ vendorOnly: 'N', description: 'x', i18nKey: 'gift-cards' }, [6])).rejects.toMatchObject({ code: 'INTERFACE_KEY_RETIRED' })
  })

  // auth-api:AUTH.E4.P1 (PM-33): a marca `vendor_only` no central falso na forma do script central 89 (NOT NULL sem DEFAULT, CHECK 'S'/'N')
  it("a marca: criar com 'S' e com 'N' grava; alterar sem ela a mantém; com ela a muda; o CHECK recusa 'X'", async () => {
    const s = await createInterface({ vendorOnly: 'S', description: 'Painel da casa', i18nKey: 'house-panel', kind: 'T', groupDefault: 'Vendas' }, [6])
    const n = await createInterface({ vendorOnly: 'N', description: 'Vale', i18nKey: 'gift-vouchers', kind: 'T', groupDefault: 'Super' }, [6])
    const mark = async (id: number) => (await rows(`SELECT vendor_only AS v FROM ${C('tb_interface')} WHERE id = ?`, [id]))[0].v
    expect([await mark(s.id), await mark(n.id)]).toEqual(['S', 'N'])
    expect((await fetchInterface(s.id)).vendorOnly).toBe('S')
    await editInterface(s.id, { description: 'Painel', i18nKey: 'house-panel', kind: 'T', groupDefault: 'Vendas' }, [6])
    expect(await mark(s.id)).toBe('S')
    await editInterface(s.id, { description: 'Painel', i18nKey: 'house-panel', kind: 'T', groupDefault: 'Vendas', vendorOnly: 'N' }, [6])
    expect(await mark(s.id)).toBe('N')
    await expect(root.query(`UPDATE ${C('tb_interface')} SET vendor_only = 'X' WHERE id = ?`, [s.id])).rejects.toMatchObject({ errno: 4025 })
    await expect(root.query(`UPDATE ${C('tb_interface')} SET vendor_only = 's' WHERE id = ?`, [s.id])).rejects.toMatchObject({ errno: 4025 })
    expect(await mark(s.id)).toBe('N')
  })

  it('D-AU29: a interface com config perde o CONFIGURAR sem recusa', async () => {
    const now = '2026-12-12 10:00:00'
    await root.query(`INSERT INTO ${C('tb_interface_has_config')} (tb_interface_id, name, description, kind, default_content, scope, created_at, updated_at, deleted)
      VALUES (70, 'page_size', 'Linhas', 'Integer', '25', 'U', ?, ?, 'N')`, [now, now])
    await editInterface(70, { description: 'Relatório', i18nKey: 'legacy-report', kind: 'T', groupDefault: 'Cadastros' }, [6, 11])
    await editInterface(70, { description: 'Relatório', i18nKey: 'legacy-report', kind: 'T', groupDefault: 'Cadastros' }, [6])
    expect((await fetchInterface(70)).privilegeIds).toEqual([6])
  })

  it('a falha no MEIO de syncInterfacePrivileges desfaz o tb_interface (a mesma transação)', async () => {
    const real = jest.requireActual('../registry/registry.repository') as typeof repo
    const spy = jest.spyOn(repo, 'syncInterfacePrivileges').mockImplementationOnce(async (conn, interfaceId, ids) => {
      await real.syncInterfacePrivileges(conn, interfaceId, ids)   // os pares JÁ foram gravados na transação
      throw new Error('queda no meio do sincronismo')
    })
    try {
      await expect(createInterface({ vendorOnly: 'N', description: 'Meio', i18nKey: 'half-way', kind: 'T', groupDefault: 'Cadastros' }, [6]))
        .rejects.toThrow('queda no meio do sincronismo')
    } finally { spy.mockRestore() }
    expect(await rows(`SELECT id FROM ${C('tb_interface')} WHERE i18n_key = 'half-way'`)).toEqual([])
    expect(await rows(`SELECT p.tb_interface_id FROM ${C('tb_interface_has_privilege')} p
      LEFT JOIN ${C('tb_interface')} i ON i.id = p.tb_interface_id WHERE i.id IS NULL`)).toEqual([])
  })

  // auth-api:AUTH.E3.P3 (PM-35): o par grava sem `ON DUPLICATE KEY UPDATE` (o GRANT por coluna da `auth_api` não deixa — 1143 em
  // `tb_interface_id`, o 500 do POST /v1/interfaces). Aqui a conta é a administrativa, então o que se prova é o efeito do SQL novo no banco:
  // o excluído volta na MESMA linha, o que falta nasce, o que sobra sai, e repetir a lista não dá 1062. O GRANT é do `test:grants`.
  it('o par tela × privilégio: reativa o excluído na mesma linha, cria o que falta, desativa o resto; repetir a lista não muda nada', async () => {
    const then = '2026-12-10 08:00:00'
    await root.query(`INSERT INTO ${C('tb_interface')} (id, group_default, i18n_key, description, kind, vendor_only, created_at, updated_at, deleted)
      VALUES (500, 'Cadastros', NULL, 'Tela do par', 'T', 'N', ?, ?, 'N')`, [then, then])
    for (const [p, active, deleted] of [[1, 'S', 'N'], [6, 'S', 'N'], [3, 'N', 'S']] as const) {
      await root.query(`INSERT INTO ${C('tb_interface_has_privilege')} (tb_interface_id, tb_privilege_id, active, created_at, updated_at, deleted)
        VALUES (500, ?, ?, ?, ?, ?)`, [p, active, then, then, deleted])
    }
    const pairs = () => rows(`SELECT tb_privilege_id AS p, active, deleted, created_at AS c FROM ${C('tb_interface_has_privilege')}
      WHERE tb_interface_id = 500 ORDER BY tb_privilege_id`)
    const input: InterfaceInput = { description: 'Tela do par', kind: 'T', groupDefault: 'Cadastros' }
    await editInterface(500, input, [6, 3, 8])
    const after = await pairs()
    expect(after.map(r => [r.p, r.active, r.deleted])).toEqual([[1, 'S', 'S'], [3, 'S', 'N'], [6, 'S', 'N'], [8, 'S', 'N']])
    expect(after.filter(r => r.p !== 8).map(r => r.c)).toEqual([then, then, then])   // a mesma linha: o created_at é o de antes
    expect(after.find(r => r.p === 8)?.c).not.toBe(then)                               // o 8 nasceu agora
    await editInterface(500, input, [6, 3, 8])                                         // de novo: nada além do updated_at, sem 1062
    expect(await pairs()).toEqual(after)
    expect((await fetchInterface(500)).privilegeIds).toEqual([3, 6, 8])
  })
})
