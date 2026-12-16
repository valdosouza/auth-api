import 'dotenv/config'
import crypto from 'crypto'
import mysql, { Connection } from 'mysql2/promise'
import { AuthDbConfig } from '../db/config'
import { runMigrations } from '../db/migrations'
import { createAuthPool } from '../db/pool'
import { assertCredentialDomainEnforced } from '../db/credential-schema'
import { STRICT_SESSION_SQL } from 'setes-db/session'
import { migrateCredentials, CHILD_TABLES, CHILD_COPY_KIND, CHILD_COPY_TABLE } from '../migration/credentials'
import { splitStatements } from 'setes-db/migrations'
import { MIGRATIONS_DIR } from '../db/migrations'
import fs from 'fs'
import path from 'path'
import { boot } from '../boot'
import { migrationConnection, migrationEnv, writeCutoverFact } from '../test-setup/live-accounts'

/**
 * AUTH.E2.P2 — suíte AO VIVO em descartáveis: o destino `auth_api_adv_p2_<tag>_dst` (pelas migrations) e uma ORIGEM falsa
 * `auth_api_adv_p2_<tag>_src` com as tabelas de `setes_central` copiadas só na ESTRUTURA (`CREATE TABLE … LIKE` — nenhuma linha lida,
 * nenhuma escrita em setes_central). Roda com `npm run test:live`. A conta ADMINISTRATIVA do dev prepara e limpa a origem e cria e apaga as
 * cópias; o ATO e as gravações de manutenção no destino com `@auth_credential_resync = 1` são da conta de MIGRAÇÃO `auth_api_migration`
 * (AUTH.E2.P7.T7, D-AU50 (2): a única que os gatilhos da 004 dispensam do carimbo e a única que o ato aceita).
 */
// AUTH.E2.P7.T7: a 004 refaz os 15 gatilhos (30 DDL) — cada banco novo leva segundos a mais; com a máquina cheia, mais que os 5 s do jest
jest.setTimeout(60_000)

const admin = { user: process.env.AUTH_LIVE_ADMIN_USER ?? '', password: process.env.AUTH_LIVE_ADMIN_PASSWORD ?? '' }
const host = process.env.DB_HOST ?? '127.0.0.1'
const port = Number(process.env.DB_PORT ?? 3306)
const tag = crypto.randomBytes(3).toString('hex')
const SRC = `auth_api_adv_p2_${tag}_src`
const DST = `auth_api_adv_p2_${tag}_dst`
const NEG = `auth_api_adv_p2_${tag}_neg`
const cfg = (database: string): AuthDbConfig => ({ host, port, user: admin.user, password: admin.password, database })

const SCRYPT1 = 'scrypt$N=32768,r=8,p=3$' + 'Q'.repeat(20) + 'AB==$' + 'Z'.repeat(42) + 'k='
const MD5_2 = 'E10ADC3949BA59ABBE56E057F20F883E'
const MD5_3 = '25d55ad283aa400af464c76d713c07ad'
const HMAC_SECRET = 'segredo-de-teste'
const hmac = (user: number, seq: number, hash: string, email: string, code: string) =>
  crypto.createHmac('sha256', HMAC_SECRET).update(`${user}:${seq}:${hash}:${email}:${code}`).digest('hex')

let root: Connection
let ato: Connection
/** A conexão de MANUTENÇÃO do destino (a limpeza e o estado montado à mão): a conta de migração com a variável do ato ligada. */
let mnt: Connection

async function run(commit: boolean) {
  return migrateCredentials(ato, { sourceDb: SRC, targetDb: DST, commit })
}
async function count(table: string, db = DST): Promise<number> {
  const [[r]] = await root.query<any[]>(`SELECT COUNT(*) AS n FROM \`${db}\`.\`${table}\``)
  return Number(r.n)
}

beforeAll(async () => {
  if (!admin.user) throw new Error('AUTH_LIVE_ADMIN_USER ausente no .env')
  root = await mysql.createConnection({ host, port, user: admin.user, password: admin.password, dateStrings: true, multipleStatements: false })
  await root.query(`SET time_zone = '+00:00'`)
  await root.query(`CREATE DATABASE \`${SRC}\` CHARACTER SET utf8mb4`)
  for (const t of ['tb_user', 'tb_mailing', 'tb_entity_has_mailing', ...CHILD_TABLES]) {
    await root.query(`CREATE TABLE \`${SRC}\`.\`${t}\` LIKE \`setes_central\`.\`${t}\``)
  }
  // 1 viva scrypt (T); 2 viva MD5 sem instante; 3 EXCLUÍDA com senha e o MESMO e-mail da 1 (D-AU15); 4 viva SEM senha
  const now = '2026-11-15 12:00:00'
  for (const [id, email] of [[11, 'Um@Teste.com'], [12, 'dois@teste.com'], [14, 'quatro@teste.com']] as const) {
    await root.query(`INSERT INTO \`${SRC}\`.tb_mailing (id, email, created_at, updated_at) VALUES (?, ?, ?, ?)`, [id, email, now, now])
  }
  const link = (user: number, mail: number) => root.query(
    `INSERT INTO \`${SRC}\`.tb_entity_has_mailing (tb_entity_id, tb_mailing_id, tb_mailing_group_id, created_at, updated_at) VALUES (?, ?, 2, ?, ?)`,
    [user, mail, now, now])
  await link(1, 11); await link(2, 12); await link(3, 11); await link(4, 14)
  await root.query(`INSERT INTO \`${SRC}\`.tb_user (id, password, password_set_at, password_author_role, active, created_at, updated_at, deleted) VALUES
    (1, ?, '2026-11-10 09:08:07', 'T', 'S', ?, ?, 'N'),
    (2, ?, NULL, NULL, 'S', ?, ?, 'N'),
    (3, ?, '2026-10-01 00:00:01', 'A', 'N', ?, ?, 'S'),
    (4, NULL, NULL, NULL, 'S', ?, ?, 'N')`, [SCRYPT1, now, now, MD5_2, now, now, MD5_3, now, now, now, now])
  await root.query(`INSERT INTO \`${SRC}\`.tb_user_password_reset (tb_user_id, seq, code_hmac, failed_attempts, used_at, created_at) VALUES
    (1, 1, ?, 0, '2026-11-14 10:00:00', '2026-11-14 09:59:00'), (1, 2, ?, 2, NULL, '2026-11-15 11:50:00'), (4, 1, ?, 0, NULL, '2026-11-15 11:00:00')`,
    [hmac(1, 1, SCRYPT1, 'Um@Teste.com', '111111'), hmac(1, 2, SCRYPT1, 'Um@Teste.com', '222222'), hmac(4, 1, '', 'quatro@teste.com', '444444')])
  await root.query(`INSERT INTO \`${SRC}\`.tb_user_password_reset_notice (tb_user_id, seq, kind, created_at) VALUES (1, 1, 'E', '2026-11-14 10:30:00')`)
  await root.query(`INSERT INTO \`${SRC}\`.tb_user_login_failure (tb_user_id, seq, created_at) VALUES (2, 1, '2026-11-15 11:58:00'), (2, 2, '2026-11-15 11:59:00')`)
  await root.query(`INSERT INTO \`${SRC}\`.tb_user_login_block_notice (tb_user_id, seq, created_at) VALUES (2, 1, '2026-11-15 11:59:30')`)
  // o setes-api grava updated_at = NOW() em toda escrita das filhas (auth.repository.ts) — a origem falsa também (re-gate socrático N1)
  for (const t of CHILD_TABLES) await root.query(`UPDATE \`${SRC}\`.\`${t}\` SET updated_at = created_at`)
  await runMigrations(cfg(DST))
  ato = await migrationConnection()
  await ato.query(STRICT_SESSION_SQL)
  mnt = await migrationConnection()
  await mnt.query('SET @auth_credential_resync = 1')   // a conexão de manutenção do teste (limpeza) — como o ato
})

afterAll(async () => {
  await ato?.end()
  await mnt?.end()
  for (const db of [SRC, DST, NEG]) {
    if (!/^auth_api_adv_p2_[0-9a-f]{6}_(src|dst|neg)$/.test(db)) throw new Error(`recusa apagar ${db}`)
    await root.query(`DROP DATABASE IF EXISTS \`${db}\``)
  }
  await root.end()
})

describe('002 — o domínio da credencial no motor', () => {
  it('as sondas do boot passam (CHECKs e 1406)', async () => {
    const pool = createAuthPool(cfg(DST))
    try { await expect(assertCredentialDomainEnforced(pool)).resolves.toBeUndefined() } finally { await pool.end() }
  })

  it('o boot real sobe sobre a 002', async () => {
    const { pool } = await boot({ DB_HOST: host, DB_PORT: String(port), DB_USER: admin.user, DB_PASSWORD: admin.password, AUTH_DB_NAME: DST, ...migrationEnv() })
    await pool.end()
  })

  it('UNIQUE só entre vivas, e-mail imutável, filha só com credencial — tudo desfeito', async () => {
    await mnt.beginTransaction()
    try {
      const ins = (id: number, email: string, deleted: string) => mnt.query(
        `INSERT INTO \`${DST}\`.tb_user_credential (tb_user_id, login_email, password_hash, created_at, deleted) VALUES (?, ?, ?, UTC_TIMESTAMP(), ?)`,
        [id, email, MD5_2, deleted])
      await ins(901, 'x@t.com', 'N')
      await ins(902, 'x@t.com', 'S')
      await ins(903, 'X@T.COM', 'S')
      await expect(ins(904, 'X@t.com', 'N')).rejects.toMatchObject({ code: 'ER_DUP_ENTRY' })
      await expect(mnt.query(`UPDATE \`${DST}\`.tb_user_credential SET login_email = 'X@t.com' WHERE tb_user_id = 901`))
        .rejects.toMatchObject({ sqlState: '45000' })
      await mnt.query(`UPDATE \`${DST}\`.tb_user_credential SET deleted = 'S' WHERE tb_user_id = 901`)
      await ins(905, 'x@t.com', 'N')   // a viva saiu: o e-mail volta a ficar livre entre vivas
      await expect(mnt.query(`INSERT INTO \`${DST}\`.tb_user_login_failure (tb_user_id, seq, created_at) VALUES (999, 1, UTC_TIMESTAMP())`))
        .rejects.toMatchObject({ code: 'ER_NO_REFERENCED_ROW_2' })
    } finally {
      await mnt.rollback()
    }
  })

  it('nenhuma FK para fora do auth_api', async () => {
    const [[r]] = await root.query<any[]>(`SELECT COUNT(*) AS n FROM information_schema.KEY_COLUMN_USAGE
      WHERE TABLE_SCHEMA = ? AND REFERENCED_TABLE_SCHEMA IS NOT NULL AND REFERENCED_TABLE_SCHEMA <> TABLE_SCHEMA`, [DST])
    expect(Number(r.n)).toBe(0)
  })
})

describe('o ato — origem → auth_api', () => {
  it('ENSAIO faz tudo e desfaz', async () => {
    const rep = await run(false)
    expect(rep.committed).toBe(false)
    expect(rep.credentials).toMatchObject({ inserted: 3, live: 2, deleted: 1 })
    expect(await count('tb_user_credential')).toBe(0)
  })

  it('o ato copia vivas e excluída (D-AU15) byte a byte; conta sem senha = sem linha', async () => {
    const rep = await run(true)
    expect(rep.committed).toBe(true)
    expect(rep.credentials).toMatchObject({ inserted: 3, live: 2, deleted: 1 })
    const [rows] = await root.query<any[]>(`SELECT tb_user_id, login_email, password_hash, password_set_at, password_author_role, deleted, updated_at
      FROM \`${DST}\`.tb_user_credential ORDER BY tb_user_id`)
    expect(rows).toEqual([
      { tb_user_id: 1, login_email: 'Um@Teste.com', password_hash: SCRYPT1, password_set_at: '2026-11-10 09:08:07', password_author_role: 'T', deleted: 'N', updated_at: null },
      { tb_user_id: 2, login_email: 'dois@teste.com', password_hash: MD5_2, password_set_at: null, password_author_role: null, deleted: 'N', updated_at: null },
      { tb_user_id: 3, login_email: 'Um@Teste.com', password_hash: MD5_3, password_set_at: '2026-10-01 00:00:01', password_author_role: 'A', deleted: 'S', updated_at: null },
    ])
  })

  it('as filhas vêm com os mesmos seq e valores; a filha da conta sem senha fica na origem', async () => {
    const rep = await run(false)
    expect(rep.childrenLeftAtSource).toBe(1)
    for (const t of CHILD_TABLES) {
      const [a] = await root.query<any[]>(`SELECT * FROM \`${SRC}\`.\`${t}\` WHERE tb_user_id <> 4 ORDER BY tb_user_id, seq`)
      const [b] = await root.query<any[]>(`SELECT * FROM \`${DST}\`.\`${t}\` ORDER BY tb_user_id, seq`)
      expect(a.every(r => r.updated_at !== null)).toBe(true)
      expect(b.every(r => r.updated_at === null)).toBe(true)
      expect(b.map(({ updated_at, ...r }) => r)).toEqual(a.map(({ updated_at, ...r }) => r))
    }
  })

  it('o código de troca aberto continua conferindo com os dados copiados (HMAC)', async () => {
    const [[c]] = await root.query<any[]>(`SELECT c.password_hash, c.login_email, r.code_hmac FROM \`${DST}\`.tb_user_credential c
      JOIN \`${DST}\`.tb_user_password_reset r ON (r.tb_user_id = c.tb_user_id AND r.seq = 2) WHERE c.tb_user_id = 1`)
    expect(hmac(1, 2, c.password_hash, c.login_email, '222222')).toBe(c.code_hmac)
  })

  it('a 2ª rodada não muda nada (idempotente)', async () => {
    const rep = await run(true)
    expect(rep.credentials).toMatchObject({ inserted: 0, updated: 0, unchanged: 3 })
    for (const t of CHILD_TABLES) expect(rep.children[t].inserted + rep.children[t].updated).toBe(0)
  })

  it('re-sincronia: a origem vence nos campos mutáveis enquanto a auth-api não escreveu', async () => {
    await root.query(`UPDATE \`${SRC}\`.tb_user SET password = ?, password_set_at = '2026-11-15 12:30:00', password_author_role = 'T' WHERE id = 2`, [SCRYPT1])
    await root.query(`UPDATE \`${SRC}\`.tb_user_password_reset SET failed_attempts = 3, updated_at = '2026-11-15 12:31:00' WHERE tb_user_id = 1 AND seq = 2`)
    const rep = await run(true)
    expect(rep.credentials).toMatchObject({ updated: 1, unchanged: 2 })
    expect(rep.children.tb_user_password_reset.updated).toBe(1)
    const [[r]] = await root.query<any[]>(`SELECT password_hash, password_author_role FROM \`${DST}\`.tb_user_credential WHERE tb_user_id = 2`)
    expect(r).toEqual({ password_hash: SCRYPT1, password_author_role: 'T' })
  })
})

describe('o ato falha alto e não grava nada', () => {
  async function expectRefused(pattern: RegExp) {
    const before = await Promise.all(['tb_user_credential', ...CHILD_TABLES].map(t => count(t)))
    await expect(run(true)).rejects.toThrow(pattern)
    const after = await Promise.all(['tb_user_credential', ...CHILD_TABLES].map(t => count(t)))
    expect(after).toEqual(before)
  }

  it('a auth-api já escreveu (updated_at) — a re-sincronia acabou', async () => {
    await mnt.query(`UPDATE \`${DST}\`.tb_user_credential SET updated_at = UTC_TIMESTAMP() WHERE tb_user_id = 1`)
    try { await expectRefused(/já escreveu/) } finally {
      await mnt.query(`UPDATE \`${DST}\`.tb_user_credential SET updated_at = NULL WHERE tb_user_id = 1`)
    }
  })

  it('o e-mail de login mudou na origem (D-UC1)', async () => {
    await root.query(`UPDATE \`${SRC}\`.tb_entity_has_mailing SET tb_mailing_id = 14 WHERE tb_entity_id = 2`)
    try { await expectRefused(/imutável/) } finally {
      await root.query(`UPDATE \`${SRC}\`.tb_entity_has_mailing SET tb_mailing_id = 12 WHERE tb_entity_id = 2`)
    }
  })

  it('censo: conta com senha sem e-mail de login', async () => {
    await root.query(`UPDATE \`${SRC}\`.tb_user SET password = ? WHERE id = 4`, [MD5_2])
    await root.query(`UPDATE \`${SRC}\`.tb_entity_has_mailing SET deleted = 'S' WHERE tb_entity_id = 4`)
    try { await expectRefused(/conta 4: 0 e-mails/) } finally {
      await root.query(`UPDATE \`${SRC}\`.tb_user SET password = NULL WHERE id = 4`)
      await root.query(`UPDATE \`${SRC}\`.tb_entity_has_mailing SET deleted = 'N' WHERE tb_entity_id = 4`)
    }
  })

  it('censo: o mesmo e-mail em duas contas vivas', async () => {
    await root.query(`UPDATE \`${SRC}\`.tb_user SET deleted = 'N' WHERE id = 3`)
    try { await expectRefused(/contas vivas 1, 3/) } finally {
      await root.query(`UPDATE \`${SRC}\`.tb_user SET deleted = 'S' WHERE id = 3`)
    }
  })

  it('censo: conta com dois e-mails de login', async () => {
    const now = '2026-11-15 12:00:00'
    await root.query(`INSERT INTO \`${SRC}\`.tb_entity_has_mailing (tb_entity_id, tb_mailing_id, tb_mailing_group_id, created_at, updated_at) VALUES (2, 14, 2, ?, ?)`, [now, now])
    try { await expectRefused(/conta 2: 2 e-mails/) } finally {
      await root.query(`DELETE FROM \`${SRC}\`.tb_entity_has_mailing WHERE tb_entity_id = 2 AND tb_mailing_id = 14`)
    }
  })

  it('depois de tudo, o ato volta a passar sem mudança', async () => {
    const rep = await run(false)
    expect(rep.credentials).toMatchObject({ inserted: 0, updated: 0, unchanged: 3 })
  })
})

describe('re-sincronia só anda para frente nas filhas (gate socrático, achado 1)', () => {
  async function refusedKeepingCounts(pattern: RegExp) {
    const before = await Promise.all(['tb_user_credential', ...CHILD_TABLES].map(t => count(t)))
    await expect(run(true)).rejects.toThrow(pattern)
    expect(await Promise.all(['tb_user_credential', ...CHILD_TABLES].map(t => count(t)))).toEqual(before)
  }
  it('código com mais tentativas erradas no destino (a auth-api julgou) — não zera', async () => {
    await mnt.query(`UPDATE \`${DST}\`.tb_user_password_reset SET failed_attempts = 9 WHERE tb_user_id = 1 AND seq = 2`)
    try { await refusedKeepingCounts(/failed_attempts do destino à frente/) } finally {
      await mnt.query(`UPDATE \`${DST}\`.tb_user_password_reset SET failed_attempts = 3 WHERE tb_user_id = 1 AND seq = 2`)
    }
  })
  it('código usado no destino (a auth-api consumiu) — não reabre', async () => {
    await mnt.query(`UPDATE \`${DST}\`.tb_user_password_reset SET used_at = '2026-11-15 13:00:00' WHERE tb_user_id = 1 AND seq = 2`)
    try { await refusedKeepingCounts(/used_at do destino/) } finally {
      await mnt.query(`UPDATE \`${DST}\`.tb_user_password_reset SET used_at = NULL WHERE tb_user_id = 1 AND seq = 2`)
    }
  })
  it('falha de login divergente (fato imutável)', async () => {
    await mnt.query(`UPDATE \`${DST}\`.tb_user_login_failure SET created_at = '2026-11-15 11:58:01' WHERE tb_user_id = 2 AND seq = 1`)
    try { await refusedKeepingCounts(/fato imutável/) } finally {
      await mnt.query(`UPDATE \`${DST}\`.tb_user_login_failure SET created_at = '2026-11-15 11:58:00' WHERE tb_user_id = 2 AND seq = 1`)
    }
  })
  it('o código usado NA ORIGEM (antes da janela) ainda anda para frente', async () => {
    await root.query(`UPDATE \`${SRC}\`.tb_user_password_reset SET used_at = '2026-11-15 12:40:00' WHERE tb_user_id = 1 AND seq = 2`)
    try {
      const rep = await run(false)
      expect(rep.children.tb_user_password_reset.updated).toBe(1)
    } finally {
      await root.query(`UPDATE \`${SRC}\`.tb_user_password_reset SET used_at = NULL WHERE tb_user_id = 1 AND seq = 2`)
    }
  })
})

describe('censo na colação do destino (gate socrático, achado 3)', () => {
  it('straße × strasse: distintos na origem, iguais no destino — recusa sem mostrar o e-mail', async () => {
    const now = '2026-11-15 12:00:00'
    await root.query(`INSERT INTO \`${SRC}\`.tb_mailing (id, email, created_at, updated_at) VALUES (21, 'straße@teste.com', ?, ?), (22, 'strasse@teste.com', ?, ?)`, [now, now, now, now])
    await root.query(`INSERT INTO \`${SRC}\`.tb_entity_has_mailing (tb_entity_id, tb_mailing_id, tb_mailing_group_id, created_at, updated_at) VALUES (5, 21, 2, ?, ?), (6, 22, 2, ?, ?)`, [now, now, now, now])
    await root.query(`INSERT INTO \`${SRC}\`.tb_user (id, password, active, created_at, updated_at, deleted) VALUES (5, ?, 'S', ?, ?, 'N'), (6, ?, 'S', ?, ?, 'N')`, [MD5_2, now, now, MD5_3, now, now])
    try {
      const err = await run(false).then(() => null, e => e)
      expect(String(err?.message)).toMatch(/contas vivas 5, 6/)
      expect(String(err?.message)).not.toMatch(/stra/)
    } finally {
      await root.query(`DELETE FROM \`${SRC}\`.tb_user WHERE id IN (5, 6)`)
      await root.query(`DELETE FROM \`${SRC}\`.tb_entity_has_mailing WHERE tb_entity_id IN (5, 6)`)
      await root.query(`DELETE FROM \`${SRC}\`.tb_mailing WHERE id IN (21, 22)`)
    }
  })
})

describe('as sondas do boot FALHAM quando devem (gate socrático, achado 2)', () => {
  beforeAll(async () => { await runMigrations(cfg(NEG)) })
  it('sem o CHECK do papel o boot recusa (ACEITOU)', async () => {
    await root.query(`ALTER TABLE \`${NEG}\`.tb_user_credential DROP CONSTRAINT ck_user_credential_author_role`)
    const pool = createAuthPool(cfg(NEG))
    try { await expect(assertCredentialDomainEnforced(pool)).rejects.toThrow(/ACEITOU/) } finally { await pool.end() }
  })
  it('com o CHECK sob OUTRO nome o boot recusa (outro motivo)', async () => {
    await root.query(`ALTER TABLE \`${NEG}\`.tb_user_credential ADD CONSTRAINT ck_outro_nome CHECK (password_author_role IS NULL OR password_author_role COLLATE utf8mb4_bin IN ('T','A','O'))`)
    const pool = createAuthPool(cfg(NEG))
    try { await expect(assertCredentialDomainEnforced(pool)).rejects.toThrow(/outro motivo/) } finally { await pool.end() }
  })
  it('numa sessão NÃO estrita o boot recusa (1406 não veio)', async () => {
    const loose = mysql.createPool({ host, port, user: admin.user, password: admin.password, database: DST, connectionLimit: 1 })
    loose.on('connection', (c: any) => c.query(`SET SESSION sql_mode = 'NO_ENGINE_SUBSTITUTION'`))
    try { await expect(assertCredentialDomainEnforced(loose)).rejects.toThrow(/não é estrita/i) } finally { await loose.end() }
  })
})

describe('guardas no motor (gate adversarial do P2) — uma conexão de APLICAÇÃO, sem a variável do ato', () => {
  let app: Connection
  beforeAll(async () => {
    app = await mysql.createConnection({ host, port, user: admin.user, password: admin.password, database: DST, timezone: 'Z', dateStrings: true })
    await app.query(STRICT_SESSION_SQL)
  })
  afterAll(async () => { await app?.end() })

  it('rehash que "esquece" o updated_at é carimbado pelo gatilho — e o ato recusa (não devolve o hash antigo)', async () => {
    await app.query('UPDATE tb_user_credential SET password_hash = ? WHERE tb_user_id = 2', [MD5_3])
    try {
      const [[r]] = await root.query<any[]>(`SELECT updated_at FROM \`${DST}\`.tb_user_credential WHERE tb_user_id = 2`)
      expect(r.updated_at).not.toBeNull()
      await expect(run(true)).rejects.toThrow(/já escreveu/)
      const [[h]] = await root.query<any[]>(`SELECT password_hash FROM \`${DST}\`.tb_user_credential WHERE tb_user_id = 2`)
      expect(h.password_hash).toBe(MD5_3)
    } finally {
      await mnt.query(`UPDATE \`${DST}\`.tb_user_credential SET password_hash = ?, updated_at = NULL WHERE tb_user_id = 2`, [SCRYPT1])
    }
  })

  it('REPLACE (troca do e-mail por trás) e DELETE são recusados', async () => {
    await expect(app.query(`REPLACE INTO tb_user_credential (tb_user_id, login_email, password_hash, created_at) VALUES (2, 'atacante@x.com', ?, UTC_TIMESTAMP())`, [MD5_2]))
      .rejects.toMatchObject({ sqlState: '45000' })
    await expect(app.query('DELETE FROM tb_user_credential WHERE tb_user_id = 2')).rejects.toMatchObject({ sqlState: '45000' })
    await expect(app.query('DELETE FROM tb_user_login_failure WHERE tb_user_id = 2')).rejects.toMatchObject({ sqlState: '45000' })
    const [[r]] = await root.query<any[]>(`SELECT login_email FROM \`${DST}\`.tb_user_credential WHERE tb_user_id = 2`)
    expect(r.login_email).toBe('dois@teste.com')
  })

  it('código anulado no destino não volta a valer', async () => {
    await mnt.query(`UPDATE \`${DST}\`.tb_user_password_reset SET deleted = 'S' WHERE tb_user_id = 1 AND seq = 2`)
    try { await expect(run(true)).rejects.toThrow(/anulado não volta/) } finally {
      await mnt.query(`UPDATE \`${DST}\`.tb_user_password_reset SET deleted = 'N', updated_at = NULL WHERE tb_user_id = 1 AND seq = 2`)
    }
  })

  it('o banco recusa hash com quebra de linha', async () => {
    await expect(app.query(`INSERT INTO tb_user_credential (tb_user_id, login_email, password_hash, created_at) VALUES (88, 'nl@t.com', ?, UTC_TIMESTAMP())`, [MD5_2 + '\n']))
      .rejects.toMatchObject({ errno: 4025 })
  })

  it('a sessão do ato não deixa a variável ligada depois', async () => {
    await run(false)
    const [[v]] = await ato.query<any[]>('SELECT @auth_credential_resync AS v')
    expect(v.v).toBeNull()
  })

  it('o ato pela conta ADMINISTRATIVA é recusado antes de qualquer leitura (AUTH.E2.P7.T7, D-AU50 (2))', async () => {
    const adm = await mysql.createConnection({ host, port, user: admin.user, password: admin.password, timezone: 'Z', dateStrings: true })
    try {
      await expect(migrateCredentials(adm, { sourceDb: SRC, targetDb: DST, commit: true })).rejects.toThrow(/roda só com a conta auth_api_migration/)
      const [[v]] = await adm.query<any[]>('SELECT @auth_credential_resync AS v')
      expect(v.v).toBeNull()                                   // recusou antes de ligar a variável
    } finally {
      await adm.end()
    }
    expect((await run(false)).credentials).toMatchObject({ inserted: 0, updated: 0 })
  })

  it('o boot recusa um banco sem o gatilho de carimbo', async () => {
    await root.query(`DROP TRIGGER \`${NEG}\`.trg_user_credential_bi`)
    await root.query(`ALTER TABLE \`${NEG}\`.tb_user_credential DROP CONSTRAINT ck_outro_nome`)
    await root.query(`ALTER TABLE \`${NEG}\`.tb_user_credential ADD CONSTRAINT ck_user_credential_author_role CHECK (password_author_role IS NULL OR password_author_role COLLATE utf8mb4_bin IN ('T','A','O'))`)
    const pool = createAuthPool(cfg(NEG))
    try { await expect(assertCredentialDomainEnforced(pool)).rejects.toThrow(/NÃO foi carimbada/) } finally { await pool.end() }
  })

  it('o ato depois de tudo segue passando sem mudança', async () => {
    const rep = await run(false)
    expect(rep.credentials).toMatchObject({ inserted: 0, updated: 0, unchanged: 3 })
  })
})

describe('re-gate adversarial: dono imutável, TRUNCATE e a conta da aplicação', () => {
  const servicePw = process.env.AUTH_LIVE_SERVICE_PASSWORD ?? ''

  it('o dono da credencial não muda (tomar conta por bug de escritor)', async () => {
    await expect(mnt.query(`UPDATE \`${DST}\`.tb_user_credential SET tb_user_id = 99 WHERE tb_user_id = 3`)).rejects.toMatchObject({ sqlState: '45000' })
    await expect(mnt.query(`UPDATE \`${DST}\`.tb_user_password_reset SET seq = 9 WHERE tb_user_id = 1 AND seq = 1`)).rejects.toMatchObject({ sqlState: '45000' })
  })

  it('o banco recusa e-mail de login com caractere de controle', async () => {
    await expect(mnt.query(`INSERT INTO \`${DST}\`.tb_user_credential (tb_user_id, login_email, password_hash, created_at) VALUES (89, 'ctl@t.com\t', ?, UTC_TIMESTAMP())`, [MD5_2]))
      .rejects.toMatchObject({ errno: 4025 })
  })

  it('o banco recusa e-mail com controle Unicode, espaço invisível e borda com espaço (3ª rodada, B2)', async () => {
    for (const [i, email] of [['a\u0085@t.com'], ['a\u2028@t.com'], ['a\u200B@t.com'], ['a\u00A0@t.com'], [' a@t.com']].entries()) {
      await expect(mnt.query(`INSERT INTO \`${DST}\`.tb_user_credential (tb_user_id, login_email, password_hash, created_at) VALUES (?, ?, ?, UTC_TIMESTAMP())`,
        [90 + i, email, MD5_2])).rejects.toMatchObject({ errno: 4025 })
    }
  })

  it('a conta auth_api com a variável do ato ligada continua carimbada', async () => {
    if (!servicePw) throw new Error('AUTH_LIVE_SERVICE_PASSWORD ausente no .env (usuário auth_api do dev)')
    const svc = await mysql.createConnection({ host, port, user: 'auth_api', password: servicePw, database: DST, timezone: 'Z', dateStrings: true })
    try {
      await svc.query('SET @auth_credential_resync = 1')
      await svc.query('UPDATE tb_user_credential SET password_set_at = password_set_at WHERE tb_user_id = 1')
      const [[r]] = await root.query<any[]>(`SELECT updated_at FROM \`${DST}\`.tb_user_credential WHERE tb_user_id = 1`)
      expect(r.updated_at).not.toBeNull()
      await expect(svc.query('DELETE FROM tb_user_login_failure WHERE tb_user_id = 2')).rejects.toMatchObject({ sqlState: '45000' })
    } finally {
      await svc.end()
      await mnt.query(`UPDATE \`${DST}\`.tb_user_credential SET updated_at = NULL WHERE tb_user_id = 1`)
    }
  })

  it('o boot real com a conta auth_api passa (as sondas provam que a variável não a solta)', async () => {
    const { pool } = await boot({ DB_HOST: host, DB_PORT: String(port), DB_USER: 'auth_api', DB_PASSWORD: servicePw, AUTH_DB_NAME: DST, ...migrationEnv() })
    await pool.end()
  })

  it('filha apagada por TRUNCATE (fora dos gatilhos) é acusada pelo ato — nada é reposto calado', async () => {
    const [saved] = await root.query<any[]>(`SELECT * FROM \`${DST}\`.tb_user_login_failure ORDER BY tb_user_id, seq`)
    expect(saved.length).toBe(2)
    await root.query(`TRUNCATE \`${DST}\`.tb_user_login_failure`)
    try {
      await expect(run(true)).rejects.toThrow(/sumiu do auth_api/)
      expect(await count('tb_user_login_failure')).toBe(0)
    } finally {
      for (const r of saved) {
        await mnt.query(`INSERT INTO \`${DST}\`.tb_user_login_failure (tb_user_id, seq, created_at, updated_at, deleted) VALUES (?, ?, ?, NULL, ?)`,
          [r.tb_user_id, r.seq, r.created_at, r.deleted])
      }
    }
    const rep = await run(false)
    expect(rep.children.tb_user_login_failure).toMatchObject({ inserted: 0, updated: 0, unchanged: 2 })
  })
})

describe('re-sincronia legítima: filha NOVA na origem de conta já copiada (3ª rodada do socrático, D)', () => {
  it('a falha de login criada depois da cópia entra; a do mesmo segundo da cópia também', async () => {
    const [[c]] = await root.query<any[]>(`SELECT created_at FROM \`${DST}\`.tb_user_credential WHERE tb_user_id = 2`)
    await root.query(`INSERT INTO \`${SRC}\`.tb_user_login_failure (tb_user_id, seq, created_at, updated_at) VALUES (2, 3, UTC_TIMESTAMP(), UTC_TIMESTAMP())`)
    await root.query(`INSERT INTO \`${SRC}\`.tb_user_login_failure (tb_user_id, seq, created_at, updated_at) VALUES (2, 4, ?, ?)`, [c.created_at, c.created_at])
    const rep = await run(false)
    expect(rep.children.tb_user_login_failure).toMatchObject({ inserted: 2, unchanged: 2 })
  })
})

describe('o registro do que o ato copiou (AUTH.E2.P7.T8; D-AU24, D-AU58)', () => {
  const REG = () => `\`${DST}\`.\`${CHILD_COPY_TABLE}\``
  async function registry(): Promise<string[]> {
    const [rows] = await root.query<any[]>(`SELECT kind, tb_user_id, seq FROM ${REG()}`)
    return rows.map(r => `${r.kind}:${r.tb_user_id}:${r.seq}`).sort()
  }
  async function children(): Promise<string[]> {
    const out: string[] = []
    for (const t of CHILD_TABLES) {
      const [rows] = await root.query<any[]>(`SELECT tb_user_id, seq FROM \`${DST}\`.\`${t}\``)
      out.push(...rows.map(r => `${CHILD_COPY_KIND[t]}:${r.tb_user_id}:${r.seq}`))
    }
    return out.sort()
  }
  async function restore(table: string, rows: any[]) {
    for (const r of rows) {
      const cols = Object.keys(r)
      await mnt.query(`INSERT INTO \`${DST}\`.\`${table}\` (${cols.map(c => `\`${c}\``).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
        cols.map(c => r[c]))
    }
  }

  it('cada filha copiada tem a sua linha no registro, e só ela', async () => {
    const reg = await registry()
    expect(reg.length).toBeGreaterThan(0)
    expect(reg).toEqual(await children())
  })

  it('a filha copiada numa re-sincronia e depois apagada do destino é ACUSADA (achado M1 — a regra do created_at a deixava voltar calada)', async () => {
    // o aviso de troca nasce na origem 1 s DEPOIS da cópia da credencial: a regra antiga (filha mais velha que a credencial) não o acusava
    await root.query(`INSERT INTO \`${SRC}\`.tb_user_password_reset_notice (tb_user_id, seq, kind, created_at, updated_at)
      SELECT 1, 2, 'E', created_at + INTERVAL 1 SECOND, created_at + INTERVAL 1 SECOND FROM \`${DST}\`.tb_user_credential WHERE tb_user_id = 1`)
    const rep = await run(true)
    expect(rep.children.tb_user_password_reset_notice).toMatchObject({ inserted: 1, unchanged: 1 })
    expect(await registry()).toContain('A:1:2')
    const [saved] = await root.query<any[]>(`SELECT * FROM \`${DST}\`.tb_user_password_reset_notice ORDER BY tb_user_id, seq`)
    expect(saved.length).toBe(2)
    // só a filha da re-sincronia some: o TRUNCATE leva as duas e a manutenção repõe a da 1ª cópia (a mais velha que a credencial)
    await root.query(`TRUNCATE \`${DST}\`.tb_user_password_reset_notice`)
    await restore('tb_user_password_reset_notice', saved.filter(r => Number(r.seq) === 1))
    try {
      await expect(run(true)).rejects.toThrow(/tb_user_password_reset_notice \(1:2\): existia na cópia anterior e sumiu do auth_api/)
      expect(await count('tb_user_password_reset_notice')).toBe(1)
    } finally {
      await restore('tb_user_password_reset_notice', saved.filter(r => Number(r.seq) === 2))
    }
    expect((await run(false)).children.tb_user_password_reset_notice).toMatchObject({ inserted: 0, updated: 0, unchanged: 2 })
  })

  it('o registro recusa outra conta: a administrativa e a de migração sem a variável do ato', async () => {
    const before = await registry()
    const sql = `INSERT INTO ${REG()} (tb_user_id, kind, seq, created_at) VALUES (1, 'F', 900, UTC_TIMESTAMP())`
    await expect(root.query(sql)).rejects.toMatchObject({ sqlState: '45000', sqlMessage: expect.stringMatching(/so o ato da credencial/) })
    const bare = await migrationConnection()
    try {
      await expect(bare.query(sql)).rejects.toMatchObject({ sqlState: '45000' })
    } finally {
      await bare.end()
    }
    expect(await registry()).toEqual(before)
  })

  it('o registro não muda nem se apaga — nem pela conta de migração com a variável do ato (UPDATE, DELETE, REPLACE)', async () => {
    const before = await registry()
    await expect(mnt.query(`UPDATE ${REG()} SET updated_at = UTC_TIMESTAMP() WHERE tb_user_id = 1`)).rejects.toMatchObject({ sqlState: '45000' })
    await expect(mnt.query(`DELETE FROM ${REG()} WHERE tb_user_id = 1`)).rejects.toMatchObject({ sqlState: '45000' })
    await expect(mnt.query(`REPLACE INTO ${REG()} (tb_user_id, kind, seq, created_at) VALUES (1, 'A', 1, UTC_TIMESTAMP())`))
      .rejects.toMatchObject({ sqlState: '45000' })
    expect(await registry()).toEqual(before)
  })

  it('os CHECKs do registro recusam pelo NOME, mesmo para a sessão do ato (PADROES §11 regra 11; molde da 003)', async () => {
    const before = await registry()
    const ins = (kind: string, seq: number, deleted = 'N') => mnt.query(
      `INSERT INTO ${REG()} (tb_user_id, kind, seq, created_at, deleted) VALUES (1, ?, ?, UTC_TIMESTAMP(), ?)`, [kind, seq, deleted])
    const byName = (name: string) => expect.objectContaining({ sqlMessage: expect.stringContaining(name) })
    await expect(ins('X', 901)).rejects.toEqual(byName('ck_credential_act_child_copy_kind'))
    await expect(ins('c', 902)).rejects.toEqual(byName('ck_credential_act_child_copy_kind'))
    await expect(ins('C', 0)).rejects.toEqual(byName('ck_credential_act_child_copy_seq'))
    await expect(ins('C', 903, 'S')).rejects.toEqual(byName('ck_credential_act_child_copy_deleted'))
    await expect(ins('C', 904, 'n')).rejects.toEqual(byName('ck_credential_act_child_copy_deleted'))
    expect(await registry()).toEqual(before)
  })

  it('o TRUNCATE do registro é acusado pela pós-condição; o da credencial o motor recusa pela FK (D-AU58)', async () => {
    const [saved] = await root.query<any[]>(`SELECT tb_user_id, kind, seq FROM ${REG()}`)
    await root.query(`TRUNCATE ${REG()}`)
    try {
      await expect(run(false)).rejects.toThrow(/o registro da cópia \(tb_credential_act_child_copy\) e tb_user_password_reset divergem/)
    } finally {
      for (const r of saved) {
        await mnt.query(`INSERT INTO ${REG()} (tb_user_id, kind, seq, created_at) VALUES (?, ?, ?, UTC_TIMESTAMP())`, [r.tb_user_id, r.kind, r.seq])
      }
    }
    await expect(run(false)).resolves.toMatchObject({ committed: false })
    await expect(root.query(`TRUNCATE \`${DST}\`.tb_user_credential`)).rejects.toMatchObject({ errno: 1701 })
  })

  it('sem um gatilho do registro o ato recusa antes de ler (PADROES §11 regra 15)', async () => {
    const ddl = splitStatements(fs.readFileSync(path.join(MIGRATIONS_DIR, '005_credential_act_child_copy.sql'), 'utf8'))
      .find(x => x.startsWith('CREATE TRIGGER `trg_credential_act_child_copy_bd`'))
    expect(ddl).toBeDefined()
    await root.query(`DROP TRIGGER \`${DST}\`.\`trg_credential_act_child_copy_bd\``)
    const inDst = await mysql.createConnection({ host, port, user: admin.user, password: admin.password, database: DST })
    try {
      await expect(run(false)).rejects.toThrow(/registro da cópia .*incompleto — trg_credential_act_child_copy_bd ausente — nada lido/)
    } finally {
      await inDst.query(ddl!)
      await inDst.end()
    }
    await expect(run(false)).resolves.toMatchObject({ committed: false })
  })
})

describe('por último — linhas a mais no destino (nada se apaga, nem no teste: sem limpeza)', () => {
  async function expectRefused(pattern: RegExp) {
    const before = await Promise.all(['tb_user_credential', ...CHILD_TABLES].map(t => count(t)))
    await expect(run(true)).rejects.toThrow(pattern)
    expect(await Promise.all(['tb_user_credential', ...CHILD_TABLES].map(t => count(t)))).toEqual(before)
  }
  it('filha no destino sem par na origem', async () => {
    await mnt.query(`INSERT INTO \`${DST}\`.tb_user_login_failure (tb_user_id, seq, created_at) VALUES (1, 50, UTC_TIMESTAMP())`)
    await expectRefused(/tb_user_login_failure sem par/)
    await expect(mnt.query(`DELETE FROM \`${DST}\`.tb_user_login_failure WHERE tb_user_id = 1 AND seq = 50`)).rejects.toMatchObject({ sqlState: '45000' })
  })
  it('credencial no destino sem par na origem', async () => {
    await mnt.query(`INSERT INTO \`${DST}\`.tb_user_credential (tb_user_id, login_email, password_hash, created_at) VALUES (77, 'orfa@t.com', ?, UTC_TIMESTAMP())`, [MD5_2])
    await expectRefused(/sem par na origem \(contas 77\)/)
  })
  it('a filha escrita fora do ato nasce carimbada (3ª rodada, B3)', async () => {
    const plain = await mysql.createConnection({ host, port, user: admin.user, password: admin.password, database: DST, dateStrings: true })
    try {
      await plain.query("INSERT INTO tb_user_login_block_notice (tb_user_id, seq, created_at) VALUES (1, 77, UTC_TIMESTAMP())")
      const [[r]] = await root.query<any[]>(`SELECT updated_at FROM \`${DST}\`.tb_user_login_block_notice WHERE tb_user_id = 1 AND seq = 77`)
      expect(r.updated_at).not.toBeNull()
      await expect(run(false)).rejects.toThrow(/sem par/)
    } finally {
      await plain.end()
    }
  })
})

describe('por fim — depois do fato o ato não re-sincroniza (gate A9 do P7; o fato não volta, por isso é o último)', () => {
  it('com o fato gravado no destino, o ato recusa antes de copiar (a credencial é da auth-api, §11.10)', async () => {
    await writeCutoverFact(DST)
    await expect(run(false)).rejects.toThrow(/O fato da janela já foi gravado no `auth_api_adv_p2_[0-9a-f]{6}_dst`: a credencial é da auth-api/)
  })
})
