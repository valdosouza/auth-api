import 'dotenv/config'
import crypto from 'crypto'
import mysql, { Connection } from 'mysql2/promise'
import { CENTRAL_READS, CENTRAL_WRITES } from '../login/central-readiness'
import { AuthDbConfig } from '../db/config'
import { runMigrations } from '../db/migrations'
import { installTenantWriters } from '../ops/tenant-writers'
import { installAccessFreeze } from '../ops/access-freeze'
import { assertSessionViewReadable } from '../access/access'
import { writeCutoverFact, migrationConnection } from '../test-setup/live-accounts'
import { CREDENTIAL_ACT_READS, credentialActReads } from '../migration/credentials'
import { syncInterfacePrivileges } from '../registry/registry.repository'
import { centralDb } from '../db/central'
import type { Queryable } from '../db/connection'

/**
 * A conferência do GRANT (ops/grants.sql §3) no MySQL do dev — `npm run test:grants`, DEPOIS de o ops/grants.sql ser aplicado (o "vai").
 * AUTH.E2.P1.T2 (o mínimo), AUTH.E2.P3 (o login no central) e auth-api:AUTH.E2.P4 (mudanças 7 e 11 — reescrito para o GRANT novo):
 *   - a conta de serviço `auth_api`: lê e escreve no central SÓ as colunas de CENTRAL_READS/CENTRAL_WRITES (INSERT e UPDATE separados,
 *     nunca DELETE nem a senha antiga); lê os clientes `setes_*` pelo curinga, com a LINHA DE SOMBRA no `setes_central`; nunca escreve
 *     direto num cliente (a recusa vem antes de qualquer linha — `WHERE 1 = 0`);
 *   - a CONTA-DONA `auth_api_tenant_writer@localhost`: ACCOUNT LOCK, não entra; só SELECT/INSERT/UPDATE nos clientes (+ EXECUTE nas cópias),
 *     nada de DELETE/ALL; como DEFINER das procedures numa cópia descartável ela ESCREVE no cliente pela chamada da `auth_api` — prova do
 *     EXECUTE do CALL interno ao `sp_atw_assert` (gates de 2026-12-13);
 *   - a conta de TESTE do sync `auth_api_adv_sync`: com os gatilhos do central (`--sync auth_api_adv_sync`) grava só `kind = 'SYNC'`; outro
 *     `kind`, ou trocar o `kind`, é recusado com 1644. Sem a conta (o "vai" não aplicado), este bloco FALHA — não é pulado;
 *   - AUTH.E2.P7.T7 (D-AU50): em DUAS FASES — o fato da janela do `auth_api` do dev diz qual linha da casa vale para a conta do serviço (NULL:
 *     o ALL de antes; gravado: só SELECT, INSERT, UPDATE, DELETE e EXECUTE); e a conta de MIGRAÇÃO roda as leituras do ato da credencial
 *     no `setes_central` do dev (escolha 13 da ficha), com `LIMIT 0` e as mesmas travas, numa transação desfeita — a falta de permissão
 *     aparece antes da janela.
 * Nenhuma escrita em `setes_central` nem em `setes_*` reais: as tentativas no real são `WHERE 1 = 0` (recusadas antes de qualquer linha) e
 * as escritas de verdade vão para cópias `auth_api_adv_p4g_<tag>*`, apagadas no fim.
 */
jest.setTimeout(60_000)

const host = process.env.DB_HOST ?? '127.0.0.1'
const port = Number(process.env.DB_PORT ?? 3306)
const password = process.env.AUTH_LIVE_SERVICE_PASSWORD ?? ''
const syncPassword = process.env.AUTH_LIVE_SYNC_PASSWORD ?? ''
const admin = { user: process.env.AUTH_LIVE_ADMIN_USER ?? '', password: process.env.AUTH_LIVE_ADMIN_PASSWORD ?? '' }
const tag = crypto.randomBytes(3).toString('hex')
const HOUSE = `auth_api_adv_p4g_${tag}`
const CLI = `auth_api_adv_p4g_${tag}_cli`
const CENTRAL = `auth_api_adv_p4g_${tag}_central`
const OWNER = 'auth_api_tenant_writer'
const NOW = '2026-12-12 10:00:00'
let conn: Connection
let root: Connection

const DENIED = ['ER_TABLEACCESS_DENIED_ERROR', 'ER_DBACCESS_DENIED_ERROR', 'ER_SPECIFIC_ACCESS_DENIED_ERROR', 'ER_COLUMNACCESS_DENIED_ERROR']
const cfg = (database: string): AuthDbConfig => ({ host, port, user: admin.user, password: admin.password, database })

beforeAll(async () => {
  if (!password) throw new Error('AUTH_LIVE_SERVICE_PASSWORD ausente — aplique ops/grants.sql no dev antes desta conferência')
  if (!admin.user) throw new Error('AUTH_LIVE_ADMIN_USER ausente no .env')
  conn = await mysql.createConnection({ host, port, user: 'auth_api', password })
  root = await mysql.createConnection({ host, port, user: admin.user, password: admin.password, dateStrings: true, charset: 'utf8mb4' })
})
afterAll(async () => {
  await conn?.end()
  for (const db of [HOUSE, CLI, CENTRAL]) {
    if (!/^auth_api_adv_p4g_[0-9a-f]{6}(_cli|_central)?$/.test(db)) throw new Error(`recusa apagar ${db}`)
    await root?.query(`DROP DATABASE IF EXISTS \`${db}\``)
  }
  await root?.end()
})

async function expectDenied(sql: string, c: Connection = conn): Promise<void> {
  const err = await c.query(sql).then(() => null, e => e)
  expect([sql.slice(0, 90), err?.code]).toEqual([sql.slice(0, 90), expect.stringMatching(new RegExp(`^(${DENIED.join('|')})$`))])
}
const grantLines = async (c: Connection, forWho = 'CURRENT_USER()') =>
  ((await c.query<any[]>(`SHOW GRANTS FOR ${forWho}`))[0] as any[]).map(r => String(Object.values(r)[0]))

describe('GRANT mínimo do usuário auth_api', () => {
  it('não lê o hash em setes_central.tb_user', () => expectDenied('SELECT password FROM setes_central.tb_user LIMIT 1'))
  it('o curinga setes\\_% NÃO alcança o setes_central (linha de sombra): tabela fora da lista e SELECT * recusados', async () => {
    await expectDenied('SELECT 1 FROM setes_central.tb_user_password_reset LIMIT 0')
    await expectDenied('SELECT * FROM setes_central.tb_user LIMIT 0')
  })
  it('não cria banco setes_*', () => expectDenied('CREATE DATABASE setes_conferencia_auth'))
  it('não cria banco fiscal_api*', () => expectDenied('CREATE DATABASE fiscal_api_conferencia_auth'))
  it('cria e apaga a cópia descartável auth_api_adv*', async () => {
    await conn.query('CREATE DATABASE IF NOT EXISTS auth_api_adv_conferencia')
    await conn.query('DROP DATABASE auth_api_adv_conferencia')
  })
  it('SHOW GRANTS: a casa, as descartáveis, o curinga com a sombra e SÓ as tabelas centrais do código (CENTRAL_READS ∪ CENTRAL_WRITES)', async () => {
    const nonUsage = (await grantLines(conn)).filter(l => !/^GRANT USAGE ON \*\.\*/.test(l))
    expect(nonUsage.some(l => l.includes('`auth_api`.*'))).toBe(true)
    expect(nonUsage.some(l => l.includes('`auth\\_api\\_adv%`.*'))).toBe(true)
    expect(nonUsage.filter(l => l.includes('`setes\\_%`'))).toEqual(["GRANT SELECT ON `setes\\_%`.* TO `auth_api`@`%`"])
    expect(nonUsage.filter(l => l.includes('`setes_central`.*'))).toEqual(["GRANT SHOW VIEW ON `setes_central`.* TO `auth_api`@`%`"])
    const tables = new Set(nonUsage.flatMap(l => [...l.matchAll(/`setes_central`\.`([a-z_]+)`/g)].map(m => m[1])))
    expect([...tables].sort()).toEqual([...new Set([...Object.keys(CENTRAL_READS), ...Object.keys(CENTRAL_WRITES)])].sort())
    for (const l of nonUsage.filter(x => x.includes('`setes_central`'))) expect(l).not.toMatch(/\bDELETE\b|\bALL PRIVILEGES\b/)
  })
})

const houseLine = (account: string, privs: string) => `GRANT ${privs} ON \`auth_api\`.* TO \`${account}\`@\`%\``
const centralColumns = (lines: string[]) => Object.fromEntries(lines
  .map(l => /^GRANT SELECT \(([^)]*)\) ON `setes_central`\.`([a-z_]+)`/.exec(l))
  .filter((m): m is RegExpExecArray => !!m)
  .map(m => [m[2], m[1].split(',').map(c => c.trim().replace(/`/g, '')).sort()]))

describe('as duas fases da janela (AUTH.E2.P7.T7, D-AU50 (1)): o fato do `auth_api` do dev diz qual linha da casa vale', () => {
  it('fato NULL → a conta do serviço ainda com o ALL de antes (o REVOKE é da B5); gravado → só SELECT, INSERT, UPDATE, DELETE e EXECUTE', async () => {
    const [[fact]] = await conn.query<any[]>('SELECT cutover_at FROM auth_api.tb_access_write_cutover WHERE id = 1')
    const house = (await grantLines(conn)).filter(l => l.includes(' ON `auth_api`.* '))
    expect([fact.cutover_at === null ? 'antes' : 'depois', house]).toEqual(fact.cutover_at === null
      ? ['antes', [houseLine('auth_api', 'ALL PRIVILEGES')]]
      : ['depois', [houseLine('auth_api', 'SELECT, INSERT, UPDATE, DELETE, EXECUTE')]])
  })
})

describe('a conta de MIGRAÇÃO (auth_api_migration, ops/grants.sql §1b)', () => {
  it('SHOW GRANTS: ALL na casa e nas cópias e, no central, só o SELECT por coluna da CREDENTIAL_ACT_READS', async () => {
    const lines = (await grantLines(root, "'auth_api_migration'@'%'")).filter(l => !/^GRANT USAGE ON \*\.\*/.test(l))
    expect(lines.filter(l => !l.includes('`setes_central`')).sort()).toEqual([
      houseLine('auth_api_migration', 'ALL PRIVILEGES'),
      'GRANT ALL PRIVILEGES ON `auth\\_api\\_adv%`.* TO `auth_api_migration`@`%`',
    ].sort())
    const central = lines.filter(l => l.includes('`setes_central`'))
    expect(central.every(l => /^GRANT SELECT \(/.test(l))).toBe(true)
    expect(centralColumns(central)).toEqual(Object.fromEntries(Object.entries(CREDENTIAL_ACT_READS).map(([t, c]) => [t, [...c].sort()])))
  })
  it('as leituras do ato no setes_central do dev (escolha 13): LIMIT 0, as mesmas travas, transação desfeita — sem erro de permissão', async () => {
    const mig = await migrationConnection()
    try {
      const reads = credentialActReads('`setes_central`', true)
      await mig.beginTransaction()
      try {
        await mig.query(reads.users)
        await mig.query(reads.mails, [[0]])
        await mig.query(reads.duplicates)
        for (const sql of Object.values(reads.children)) await mig.query(sql)
      } finally {
        await mig.rollback()
      }
    } finally {
      await mig.end()
    }
  })
  it('uma coluna fora do GRANT é recusada (a chave de ativação) e a conta não escreve no central', async () => {
    const mig = await migrationConnection()
    try {
      await expectDenied('SELECT `activation_key` FROM setes_central.tb_user LIMIT 0', mig)
      await expectDenied('UPDATE setes_central.tb_user SET `password` = NULL WHERE 1 = 0', mig)
      await expectDenied('SELECT 1 FROM setes_central.tb_institution LIMIT 0', mig)
    } finally {
      await mig.end()
    }
  })
})

describe('a conta de TESTE sem DDL (auth_api_adv_exec, ops/grants.sql §2d (c))', () => {
  it('SHOW GRANTS: só SELECT, INSERT, UPDATE e DELETE nas cópias', async () => {
    const lines = (await grantLines(root, "'auth_api_adv_exec'@'%'")).filter(l => !/^GRANT USAGE ON \*\.\*/.test(l))
    expect(lines).toEqual(['GRANT SELECT, INSERT, UPDATE, DELETE ON `auth\\_api\\_adv%`.* TO `auth_api_adv_exec`@`%`'])
  })
})

describe('a sessão viva com o GRANT real (AUTH.E2.P7.T11, D-AU46 — molde fiscal-api v7.0.0 motor-banco.live.test.ts:446-449)', () => {
  it('a conta auth_api do dev lê a setes_central.vw_user_link pelas colunas da sessão (assertSessionViewReadable)', async () => {
    await expect(assertSessionViewReadable(conn)).resolves.toBe('ok')
  })
})

describe('o central (AUTH.E2.P3 + P4): lê e escreve SÓ as colunas do código, nunca a senha antiga', () => {
  it('lê cada coluna de CENTRAL_READS', async () => {
    for (const [t, cols] of Object.entries(CENTRAL_READS)) await conn.query(`SELECT ${cols.map(c => `\`${c}\``).join(', ')} FROM setes_central.\`${t}\` LIMIT 0`)
  })
  it('não lê a senha antiga, a chave de ativação, o instante nem o papel da senha', async () => {
    for (const c of ['password', 'activation_key', 'password_set_at', 'password_author_role']) await expectDenied(`SELECT ${c} FROM setes_central.tb_user LIMIT 0`)
  })
  it('UPDATE: as colunas de CENTRAL_WRITES passam (WHERE 1 = 0); outra coluna é recusada', async () => {
    for (const [t, w] of Object.entries(CENTRAL_WRITES)) {
      // `SET c = NULL` (não `c = c`, que LERIA a coluna — o código só grava o valor); `WHERE 1 = 0`: nenhuma linha
      for (const c of w.update) await conn.query(`UPDATE setes_central.\`${t}\` SET \`${c}\` = NULL WHERE 1 = 0`)
    }
    await expectDenied('UPDATE setes_central.tb_institution_has_user SET tb_user_id = NULL WHERE 1 = 0')
    await expectDenied('UPDATE setes_central.tb_user SET active = NULL WHERE 1 = 0')
  })
  it('INSERT: só com as colunas de CENTRAL_WRITES (INSERT … SELECT … WHERE 1 = 0); com outra coluna, recusado; DELETE nunca', async () => {
    for (const [t, w] of Object.entries(CENTRAL_WRITES)) {
      const cols = w.insert.map(c => `\`${c}\``).join(', ')
      await conn.query(`INSERT INTO setes_central.\`${t}\` (${cols}) SELECT ${w.insert.map(() => 'NULL').join(', ')} FROM DUAL WHERE 1 = 0`)
      await expectDenied(`DELETE FROM setes_central.\`${t}\` WHERE 1 = 0`)
    }
    await expectDenied('INSERT INTO setes_central.tb_institution_has_user (tb_institution_id, tb_user_id, invite_withdrawn_at) SELECT 1, 1, NULL FROM DUAL WHERE 1 = 0')
    await expectDenied('INSERT INTO setes_central.tb_user (id) SELECT 1 FROM DUAL WHERE 1 = 0')
  })
  // auth-api:AUTH.E3.P3 (PM-35): o `INSERT … ON DUPLICATE KEY UPDATE` do par tela × privilégio era recusado com 1143 (UPDATE em
  // `tb_interface_id`, sem GRANT) e o `POST /v1/interfaces` dava 500; o `it` acima só testa o INSERT com `WHERE 1 = 0`, que não pega isso.
  // Aqui roda o SQL REAL do código, com a conta `auth_api`, no `setes_central` do dev, em ids que não existem e dentro de uma transação
  // desfeita: o UPDATE, o SELECT e o INSERT passam pelo GRANT e só a chave estrangeira recusa (1452). Nenhuma linha fica.
  it('o par tela × privilégio grava dentro do GRANT (syncInterfacePrivileges): só a chave estrangeira recusa (1452), nada fica', async () => {
    expect(centralDb()).toBe('setes_central')
    const ghostInterface = 2147000001
    const ghostPrivilege = 2147000002
    const [[fk]] = await conn.query<any[]>('SELECT @@foreign_key_checks AS fk')
    expect(Number(fk.fk)).toBe(1)                                    // sem a chave estrangeira o INSERT não pararia e gravaria de verdade
    const [ghostsI] = await conn.query<any[]>('SELECT id FROM setes_central.tb_interface WHERE id = ?', [ghostInterface])
    const [ghostsP] = await conn.query<any[]>('SELECT id FROM setes_central.tb_privilege WHERE id = ?', [ghostPrivilege])
    expect([ghostsI, ghostsP]).toEqual([[], []])                     // os dois ids são de mentira; se existirem, nada roda
    await conn.query('START TRANSACTION')
    try {
      await expect(syncInterfacePrivileges(conn as unknown as Queryable, ghostInterface, [ghostPrivilege])).rejects.toMatchObject({ errno: 1452 })
    } finally {
      await conn.query('ROLLBACK')                                   // a `conn` é de todos os `it`: nunca deixar a transação aberta
    }
    const [left] = await conn.query<any[]>('SELECT tb_interface_id FROM setes_central.tb_interface_has_privilege WHERE tb_interface_id = ?', [ghostInterface])
    expect(left).toEqual([])
  })
})

describe('os clientes setes_* (D-AU26): a conta de serviço só LÊ — a escrita é das procedures', () => {
  it('lê pelo curinga', async () => {
    await conn.query('SELECT 1 FROM setes_setes.tb_institution_has_interface LIMIT 0')
    await conn.query('SELECT 1 FROM setes_setes.tb_user_has_privilege LIMIT 0')
  })
  it('INSERT, UPDATE e DELETE diretos recusados antes de qualquer linha', async () => {
    for (const t of ['tb_institution_has_interface', 'tb_user_has_privilege']) {
      await expectDenied(`INSERT INTO setes_setes.\`${t}\` SELECT * FROM setes_setes.\`${t}\` WHERE 1 = 0`)
      await expectDenied(`UPDATE setes_setes.\`${t}\` SET active = active WHERE 1 = 0`)
      await expectDenied(`DELETE FROM setes_setes.\`${t}\` WHERE 1 = 0`)
    }
  })
})

describe('a CONTA-DONA (auth_api_tenant_writer@localhost)', () => {
  it('existe bloqueada (ACCOUNT LOCK) — SHOW CREATE USER, a forma da ficha', async () => {
    const [[u]] = await root.query<any[]>(`SHOW CREATE USER '${OWNER}'@'localhost'`)
    expect(String(Object.values(u)[0])).toMatch(/\bACCOUNT LOCK\b/)
  })
  // As duas fases, como a conta do serviço acima: com o fato do `auth_api` do dev gravado, a conta-dona tem também as duas linhas da
  // §2d (d) no banco da casa (`ops/grants.sql`; `ownerWindowGrants` em `src/ops/window-act.ts`, que o ato aplica na (b) e confere na (h)).
  it('SHOW GRANTS: só SELECT/INSERT/UPDATE nos clientes, a sombra no central e EXECUTE só nas cópias — nada de DELETE/ALL; gravado o fato, também o fato e o EXECUTE na casa', async () => {
    const [[fact]] = await conn.query<any[]>('SELECT cutover_at FROM auth_api.tb_access_write_cutover WHERE id = 1')
    const phase = fact.cutover_at === null ? 'antes' : 'depois'
    const lines = (await grantLines(root, `'${OWNER}'@'localhost'`)).filter(l => !/^GRANT USAGE ON \*\.\*/.test(l))
    const always = [
      `GRANT SELECT, INSERT, UPDATE ON \`setes\\_%\`.* TO \`${OWNER}\`@\`localhost\``,
      `GRANT SELECT, INSERT, UPDATE, EXECUTE ON \`auth\\_api\\_adv%\`.* TO \`${OWNER}\`@\`localhost\``,
      `GRANT SHOW VIEW ON \`setes_central\`.* TO \`${OWNER}\`@\`localhost\``,
    ]
    const window = [
      `GRANT EXECUTE ON \`auth_api\`.* TO \`${OWNER}\`@\`localhost\``,
      `GRANT SELECT ON \`auth_api\`.\`tb_access_write_cutover\` TO \`${OWNER}\`@\`localhost\``,
    ]
    expect([phase, lines.sort()]).toEqual([phase, (phase === 'antes' ? always : [...always, ...window]).sort()])
  })
  it('como DEFINER das procedures numa cópia: a chamada da auth_api ESCREVE no cliente (o CALL interno ao sp_atw_assert passa)', async () => {
    await runMigrations(cfg(HOUSE))
    await installTenantWriters(root, { house: HOUSE, definer: `${OWNER}@localhost`, allowDisposable: true })
    await root.query(`CREATE DATABASE \`${CLI}\` CHARACTER SET utf8mb4`)
    for (const t of ['tb_institution_has_interface', 'tb_user_has_privilege']) await root.query(`CREATE TABLE \`${CLI}\`.\`${t}\` LIKE \`setes_setes\`.\`${t}\``)
    await writeCutoverFact(HOUSE)   // o ATO, na cópia — pela conta de migração (a 004)
    await conn.query('START TRANSACTION')
    await conn.query(`CALL \`${HOUSE}\`.sp_user_privilege_set(?, 7, 40, 10, '2,6')`, [CLI])
    await conn.query(`CALL \`${HOUSE}\`.sp_license_upsert(?, 7, 10, 'S')`, [CLI])
    await conn.query('COMMIT')
    const [rows] = await root.query<any[]>(`SELECT tb_privilege_id AS p FROM \`${CLI}\`.tb_user_has_privilege WHERE active = 'S' ORDER BY 1`)
    expect(rows.map((r: any) => r.p)).toEqual([2, 6])
    const [lic] = await root.query<any[]>(`SELECT active FROM \`${CLI}\`.tb_institution_has_interface WHERE tb_institution_id = 7 AND tb_interface_id = 10`)
    expect(lic).toEqual([{ active: 'S' }])
  })
})

describe('a conta de TESTE do sync (auth_api_adv_sync) com os gatilhos do central — D-AU28', () => {
  it('só grava o vínculo com kind SYNC no NEW e no OLD; o registro nunca', async () => {
    if (!syncPassword) throw new Error('AUTH_LIVE_SYNC_PASSWORD ausente — a conta auth_api_adv_sync nasce no "vai" do ops/grants.sql §2d (c)')
    const sync = await mysql.createConnection({ host, port, user: 'auth_api_adv_sync', password: syncPassword, dateStrings: true })
    try {
      await root.query(`CREATE DATABASE \`${CENTRAL}\` CHARACTER SET utf8mb4`)
      for (const t of ['tb_privilege', 'tb_interface', 'tb_interface_has_privilege', 'tb_institution_has_user']) {
        await root.query(`CREATE TABLE \`${CENTRAL}\`.\`${t}\` LIKE \`setes_central\`.\`${t}\``)
      }
      await installAccessFreeze(root, { central: CENTRAL, auth: 'auth_api', migration: 'adv_migr_ficticia', sync: 'auth_api_adv_sync', apply: true })
      const C = `\`${CENTRAL}\`.tb_institution_has_user`
      const ins = (id: number, kind: string) => sync.query(`INSERT INTO ${C} (tb_institution_id, tb_user_id, kind, active, created_at, updated_at) VALUES (7, ?, ?, 'S', ?, ?)`, [id, kind, NOW, NOW])
      const frozen = (p: Promise<unknown>) => p.then(() => null, (e: any) => e?.errno)
      expect(await frozen(ins(701, 'SYNC'))).toBeNull()
      expect(await frozen(ins(702, 'user'))).toBe(1644)
      expect(await frozen(sync.query(`UPDATE ${C} SET active = 'N' WHERE tb_user_id = 701`))).toBeNull()
      expect(await frozen(sync.query(`UPDATE ${C} SET kind = 'admin' WHERE tb_user_id = 701`))).toBe(1644)
      expect(await frozen(sync.query(`INSERT INTO \`${CENTRAL}\`.tb_privilege (id, description, created_at, updated_at, deleted) VALUES (9, 'X', ?, ?, 'N')`, [NOW, NOW]))).toBe(1644)
    } finally { await sync.end() }
  })
})
