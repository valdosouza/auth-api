import 'dotenv/config'
import fs from 'fs'
import path from 'path'
import mysql, { Connection } from 'mysql2/promise'

/**
 * auth-api:AUTH.E3.P1.T3 (a A3, D-AU13; PM-29) — suíte AO VIVO do esvaziamento da cópia antiga da senha em `setes_central.tb_user`.
 * Ficha: `projetos/auth-api/SUBJECT/AUTH/ficha-auth-e3-p1-copia-antiga-da-senha.md` (Vault), §6 mudanças 2 e 4. Roda com
 * `npm run test:live`, com a conta ADMINISTRATIVA do dev (`AUTH_LIVE_ADMIN_*`, passada só ao processo).
 *
 * O ENSAIO não depende do dado do dev: cria dois bancos descartáveis `auth_api_adv_e3p1_<pid>_central` e `_auth` com as tabelas copiadas
 * só na ESTRUTURA (`CREATE TABLE … LIKE`, com os CHECKs e nenhuma linha), planta linhas próprias sem hash real e roda o texto de
 * `ops/a3-legacy-password-empty.sql` com os nomes trocados. Nenhuma linha do dev é lida nem gravada por ele.
 */
jest.setTimeout(60_000)

const ROOT = path.resolve(__dirname, '..', '..')
const admin = { user: process.env.AUTH_LIVE_ADMIN_USER ?? '', password: process.env.AUTH_LIVE_ADMIN_PASSWORD ?? '' }
const host = process.env.DB_HOST ?? '127.0.0.1'
const port = Number(process.env.DB_PORT ?? 3306)
const CENTRAL = `auth_api_adv_e3p1_${process.pid}_central`
const AUTH = `auth_api_adv_e3p1_${process.pid}_auth`
const LEGACY = ['password', 'activation_key', 'password_set_at', 'password_author_role'] as const

const read = (f: string) => fs.readFileSync(path.join(ROOT, 'ops', f), 'utf8')
/** O bloco de contagem entre os marcadores, todas as vezes que aparece. */
const countBlocks = (sql: string) => [...sql.matchAll(/-- contagem-inicio\n([\s\S]*?)-- contagem-fim\n/g)].map(m => m[1])
/** Os prefixos reais trocados pelos descartáveis, numa passada só (uma passada não relê o que trocou). */
const retarget = (sql: string) =>
  sql.replace(/`?\b(setes_central|auth_api)`?\./g, (_m, db: string) => '`' + (db === 'setes_central' ? CENTRAL : AUTH) + '`.')

type Counts = Record<string, unknown>
let root: Connection

beforeAll(async () => {
  if (!admin.user) throw new Error('AUTH_LIVE_ADMIN_USER ausente (o cofre do live não foi carregado)')
  root = await mysql.createConnection({ host, port, user: admin.user, password: admin.password, dateStrings: true, multipleStatements: false })
  await root.query(`SET time_zone = '+00:00'`)
})

afterAll(async () => {
  if (!root) return
  await root.query(`DROP DATABASE IF EXISTS \`${CENTRAL}\``)
  await root.query(`DROP DATABASE IF EXISTS \`${AUTH}\``)
  await root.end()
})

describe('AUTH.E3.P1.T3 — o script da A3 esvazia as quatro colunas da cópia antiga da senha', () => {
  it('ensaio: o script esvazia as quatro colunas em linhas plantadas', async () => {
    const count = read('a3-legacy-password-count.sql')
    const empty = read('a3-legacy-password-empty.sql')
    // a medição e o script não divergem: o mesmo bloco de contagem, uma vez na medição e duas no script
    const [block] = countBlocks(count)
    expect(countBlocks(count)).toHaveLength(1)
    expect(countBlocks(empty)).toEqual([block, block])
    // o script não cita `updated_at` (A-5) nem DDL
    expect(empty.replace(/--[^\n]*/g, '')).not.toMatch(/\bupdated_at\b/)
    expect(empty.replace(/--[^\n]*/g, '')).not.toMatch(/\b(ALTER|DROP|CREATE|GRANT|REVOKE|DELETE|TRUNCATE)\b/i)
    // a troca dos nomes não deixa nome real
    expect(retarget(empty).replace(/--[^\n]*/g, '')).not.toMatch(/\b(setes_central|auth_api)\./)

    await root.query(`CREATE DATABASE \`${CENTRAL}\` CHARACTER SET utf8mb4`)
    await root.query(`CREATE DATABASE \`${AUTH}\` CHARACTER SET utf8mb4`)
    await root.query(`CREATE TABLE \`${CENTRAL}\`.tb_user LIKE setes_central.tb_user`)
    await root.query(`CREATE TABLE \`${AUTH}\`.tb_user_credential LIKE auth_api.tb_user_credential`)
    await root.query(`CREATE TABLE \`${AUTH}\`.tb_access_write_cutover LIKE auth_api.tb_access_write_cutover`)
    const [checks] = await root.query<any[]>(
      `SELECT CONSTRAINT_NAME AS n FROM information_schema.TABLE_CONSTRAINTS
        WHERE CONSTRAINT_SCHEMA = ? AND TABLE_NAME = 'tb_user' AND CONSTRAINT_TYPE = 'CHECK' AND CONSTRAINT_NAME LIKE 'ck\\_user\\_password\\_%'
        ORDER BY 1`, [CENTRAL])
    expect(checks.map(r => r.n)).toEqual(['ck_user_password_author_has_password', 'ck_user_password_author_role'])

    const t = '2026-12-01 10:00:00'
    // (1) senha, instante e papel, com credencial; (2) só senha, com credencial; (3) só activation_key; (4) senha sem credencial; (5) nada
    await root.query(`INSERT INTO \`${CENTRAL}\`.tb_user
      (id, password, password_set_at, password_author_role, active, activation_key, created_at, updated_at, deleted) VALUES
      (1, 'ENSAIO', '2026-11-30 09:08:07', 'T', 'S', NULL, ?, ?, 'N'),
      (2, 'ENSAIO', NULL, NULL, 'S', NULL, ?, ?, 'N'),
      (3, NULL, NULL, NULL, 'N', 'ENSAIO-CHAVE', ?, ?, 'N'),
      (4, 'ENSAIO', NULL, NULL, 'S', NULL, ?, ?, 'S'),
      (5, NULL, NULL, NULL, 'S', NULL, ?, NULL, 'N')`, [t, t, t, t, t, t, t, t, t])
    await root.query(`INSERT INTO \`${AUTH}\`.tb_user_credential (tb_user_id, login_email, password_hash, created_at) VALUES
      (1, 'um@ensaio.test', ?, ?), (2, 'dois@ensaio.test', ?, ?)`, ['0'.repeat(32), t, '0'.repeat(32), t])
    await root.query(`INSERT INTO \`${AUTH}\`.tb_access_write_cutover (id, cutover_at, created_at) VALUES (1, NULL, ?)`, [t])

    const [pkRows] = await root.query<any[]>(
      `SELECT COLUMN_NAME AS c FROM information_schema.KEY_COLUMN_USAGE
        WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'tb_user' AND CONSTRAINT_NAME = 'PRIMARY' ORDER BY ORDINAL_POSITION`, [CENTRAL])
    const pk = pkRows.map(r => r.c as string)
    expect(pk.length).toBeGreaterThan(0)
    const [colRows] = await root.query<any[]>(
      `SELECT COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'tb_user' ORDER BY ORDINAL_POSITION`, [CENTRAL])
    const all = colRows.map(r => r.c as string)
    const kept = all.filter(c => !(LEGACY as readonly string[]).includes(c))
    const q = (cols: string[]) => cols.map(c => '`' + c + '`').join(', ')
    const rows = async (cols: string[]) =>
      (await root.query<any[]>(`SELECT ${q(cols)} FROM \`${CENTRAL}\`.tb_user ORDER BY ${q(pk)}`))[0]
    const keptBefore = await rows(kept)
    const allBefore = await rows(all)

    /** Roda o script com os nomes trocados: as contagens de antes, o ROW_COUNT() e as de depois. */
    const runScript = async (): Promise<{ before: Counts; rowCount: number; after: Counts }> => {
      const c = await mysql.createConnection({ host, port, user: admin.user, password: admin.password, dateStrings: true, multipleStatements: true })
      try {
        const [results] = await c.query<any[]>(retarget(empty))
        const sets = (results as any[]).filter(r => Array.isArray(r)) as any[][]
        expect(sets).toHaveLength(3)
        return { before: sets[0][0], rowCount: Number(sets[1][0].linhas_esvaziadas), after: sets[2][0] }
      } finally { await c.end() }
    }

    // com o fato vazio, nada muda
    const idle = await runScript()
    expect(idle.rowCount).toBe(0)
    expect(await rows(all)).toEqual(allBefore)
    expect(idle.before).toEqual(idle.after)
    expect(Number(idle.before.total)).toBe(5)
    expect(Number(idle.before.com_alguma_coluna)).toBe(4)
    expect(Number(idle.before.senha_sem_credencial)).toBe(1)
    expect(idle.before.cutover_at).toBeNull()

    // com o fato gravado, (1), (2) e (3) ficam vazias; (4) intacta; (5) igual
    await root.query(`UPDATE \`${AUTH}\`.tb_access_write_cutover SET cutover_at = '2026-12-16 21:51:51' WHERE id = 1`)
    const done = await runScript()
    expect(done.rowCount).toBe(3)
    expect(done.before).toEqual({
      total: 5, com_alguma_coluna: '4', com_password: '3', com_activation_key: '1', com_password_set_at: '1',
      com_password_author_role: '1', senha_sem_credencial: '1', cutover_at: '2026-12-16 21:51:51',
    })
    expect(done.after).toEqual({
      total: 5, com_alguma_coluna: '1', com_password: '1', com_activation_key: '0', com_password_set_at: '0',
      com_password_author_role: '0', senha_sem_credencial: '1', cutover_at: '2026-12-16 21:51:51',
    })
    const after = await rows(['id', ...LEGACY])
    const byId = (id: number) => after.find(r => r.id === id)
    for (const id of [1, 2, 3, 5]) expect(byId(id)).toEqual({ id, password: null, activation_key: null, password_set_at: null, password_author_role: null })
    expect(byId(4)).toEqual({ id: 4, password: 'ENSAIO', activation_key: null, password_set_at: null, password_author_role: null })
    // as colunas que ficam são iguais antes e depois, linha a linha pela PK
    expect(await rows(kept)).toEqual(keptBefore)
  })

  // A-6 da ficha: fica permanente no `test:live` — um backup com senhas restaurado no dev o deixa vermelho
  it('o central do dev está sem a cópia antiga', async () => {
    const [[r]] = await root.query<any[]>(
      `SELECT COUNT(*) AS n FROM setes_central.tb_user
        WHERE password IS NOT NULL OR activation_key IS NOT NULL OR password_set_at IS NOT NULL OR password_author_role IS NOT NULL`)
    expect(`${Number(r.n)} linha(s) com cópia antiga da senha em setes_central.tb_user`)
      .toBe('0 linha(s) com cópia antiga da senha em setes_central.tb_user')
  })
})
