import type { Pool, PoolConnection } from 'mysql2/promise'
// AUTH.E2.P7.T6 (D-AU23): o reconhecimento da recusa do motor vem da biblioteca da casa — a cópia gêmea local saiu.
import { isCheckViolationOf, isDataTooLong } from 'setes-db/probes'

/**
 * O boot PROVA que o motor aplica o domínio da credencial (PADROES_BANCO §11 regra 11; herança do AUTH.E2.P1, achado B do guardião):
 * numa transação SEMPRE desfeita, grava linhas que o domínio recusa — cada uma tem de ser recusada pela constraint ESPERADA (o nome na
 * mensagem do motor) — e um texto 1 posição maior que a coluna, que a sessão ESTRITA tem de recusar com 1406 (cortado, seria válido).
 * Molde: `assertCheckRefuses`/`assertLengthRefused` do núcleo `fiscal-api/src/db/check.ts` (cópia gêmea até a biblioteca `setes-db`).
 * Cada sonda tem PK PRÓPRIA (num motor sem CHECK, a 2ª sonda não colide com a 1ª e o diagnóstico continua certo).
 */
const VALID_HASH = 'scrypt$N=32768,r=8,p=3$' + 'A'.repeat(22) + '==$' + 'B'.repeat(43) + '='
const PROBE_ID_BASE = 2147483000   // ids que nenhum ator real usa; a transação é desfeita de qualquer modo

interface CheckProbe { value: string; constraint: string; row: Record<string, unknown> }

function baseRow(i: number): Record<string, unknown> {
  return {
    tb_user_id: PROBE_ID_BASE + i, login_email: `sonda${i}@boot.invalid`, password_hash: VALID_HASH,
    password_set_at: '2026-01-01 00:00:00', password_author_role: 'T', created_at: '2026-01-01 00:00:00', deleted: 'N',
  }
}

export const CREDENTIAL_CHECK_PROBES: readonly CheckProbe[] = [
  { value: "papel 'X'", constraint: 'ck_user_credential_author_role', row: { ...baseRow(1), password_author_role: 'X' } },
  { value: "papel 't' (minúscula)", constraint: 'ck_user_credential_author_role', row: { ...baseRow(2), password_author_role: 't' } },
  { value: 'papel sem instante', constraint: 'ck_user_credential_author_has_set_at', row: { ...baseRow(3), password_set_at: null } },
  { value: 'hash em texto puro', constraint: 'ck_user_credential_password_hash', row: { ...baseRow(4), password_hash: 'senha123' } },
  { value: "deleted 's' (minúscula)", constraint: 'ck_user_credential_deleted', row: { ...baseRow(5), deleted: 's' } },
]

/** e-mail de 101 posições — cortado nas 100 da coluna seria um e-mail aceito por todo CHECK. */
export const CREDENTIAL_LENGTH_PROBE: Record<string, unknown> = { ...baseRow(6), login_email: 'x'.repeat(88) + '@boot.invalid' }

function insertSql(row: Record<string, unknown>): { sql: string; params: unknown[] } {
  const cols = Object.keys(row)
  return {
    sql: `INSERT INTO \`tb_user_credential\` (${cols.map(c => `\`${c}\``).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
    params: cols.map(c => row[c]),
  }
}

async function inRolledBackTransaction(pool: Pick<Pool, 'getConnection'>, body: (conn: PoolConnection) => Promise<void>): Promise<void> {
  const conn = await pool.getConnection()
  let reusable = true
  try {
    await conn.beginTransaction()
    await body(conn)
  } finally {
    try { await conn.rollback() } catch { reusable = false }
    if (reusable) conn.release()
    else (conn as PoolConnection & { destroy?: () => void }).destroy?.()
  }
}

/** Falha alto se o motor ACEITAR qualquer sonda, ou se a recusa vier de outra constraint/erro. */
export async function assertCredentialDomainEnforced(pool: Pick<Pool, 'getConnection'>): Promise<void> {
  if (String(CREDENTIAL_LENGTH_PROBE.login_email).length !== 101) throw new Error('sonda de comprimento mal montada')
  await inRolledBackTransaction(pool, async conn => {
    const accepted: string[] = []
    for (const p of CREDENTIAL_CHECK_PROBES) {
      const { sql, params } = insertSql(p.row)
      try {
        await conn.query(sql, params)
        accepted.push(p.value)
      } catch (err) {
        if (isCheckViolationOf(err, p.constraint)) continue
        throw new Error(`A sonda da credencial (${p.value}) foi recusada por outro motivo, não pelo ${p.constraint}: `
          + String((err as any)?.sqlMessage ?? (err as any)?.message ?? err).slice(0, 160))
      }
    }
    if (accepted.length) {
      throw new Error(`O banco ACEITOU na tb_user_credential: ${accepted.join(', ')} — o motor não aplica os CHECKs da 002 (exige MariaDB ≥ 10.2 `
        + 'ou MySQL ≥ 8.0.16) ou a migration não é a do código')
    }
    const { sql, params } = insertSql(CREDENTIAL_LENGTH_PROBE)
    let refusedLength = false
    try {
      await conn.query(sql, params)
    } catch (err) {
      if (!isDataTooLong(err)) throw err
      refusedLength = true
    }
    if (!refusedLength) throw new Error('O banco ACEITOU um login_email maior que a coluna — a sessão NÃO é estrita (D-NE172): o motor truncou calado')
    await assertCredentialGuards(conn)
  })
}

/** Espera que o comando seja recusado pelo motor com a marca dada; senão falha alto dizendo qual guarda faltou. */
async function expectRefused(conn: PoolConnection, what: string, sql: string, params: unknown[], ok: (err: any) => boolean): Promise<void> {
  let err: any = null
  try { await conn.query(sql, params) } catch (e) { err = e }
  if (!err) throw new Error(`O banco ACEITOU ${what} — falta a guarda da 002 (gatilho, UNIQUE ou FK)`)
  if (!ok(err)) throw new Error(`A sonda (${what}) foi recusada por outro motivo: ${String(err?.sqlMessage ?? err?.message ?? err).slice(0, 160)}`)
}

/**
 * Gate adversarial do P2: além dos CHECKs, o boot prova as guardas da 002 que não são CHECK — o carimbo de `updated_at` (a cerca da
 * re-sincronia), o e-mail imutável (UPDATE), nada se apaga (DELETE e REPLACE), o UNIQUE entre vivas, a FK interna das filhas e o hash
 * com quebra de linha. Mesma transação sempre desfeita; esta conexão nunca liga a variável da sessão do ato.
 */
async function assertCredentialGuards(conn: PoolConnection): Promise<void> {
  const a: Record<string, unknown> = { ...baseRow(10), login_email: 'guarda@boot.invalid' }
  const ins = insertSql(a)
  await conn.query(ins.sql, ins.params)
  const [rows] = await conn.query<any[]>('SELECT updated_at FROM `tb_user_credential` WHERE tb_user_id = ?', [a.tb_user_id])
  if (!rows[0] || rows[0].updated_at === null) {
    throw new Error('A escrita na tb_user_credential NÃO foi carimbada (updated_at NULL) — falta o gatilho trg_user_credential_bi ou a sessão liga a variável do ato')
  }
  const isTrigger = (e: any) => String(e?.sqlState ?? '') === '45000'
  await expectRefused(conn, 'trocar o e-mail de login (UPDATE)', 'UPDATE `tb_user_credential` SET login_email = ? WHERE tb_user_id = ?',
    ['outro@boot.invalid', a.tb_user_id], isTrigger)
  await expectRefused(conn, 'apagar a credencial (DELETE)', 'DELETE FROM `tb_user_credential` WHERE tb_user_id = ?', [a.tb_user_id], isTrigger)
  const rep = insertSql({ ...a, login_email: 'outro@boot.invalid' })
  await expectRefused(conn, 'trocar o e-mail por REPLACE', rep.sql.replace(/^INSERT/, 'REPLACE'), rep.params, isTrigger)
  const dup = insertSql({ ...baseRow(11), login_email: 'GUARDA@boot.invalid' })
  await expectRefused(conn, 'duas credenciais vivas com o mesmo e-mail', dup.sql, dup.params,
    e => e?.errno === 1062 || String(e?.code) === 'ER_DUP_ENTRY')
  await expectRefused(conn, 'falha de login sem credencial',
    'INSERT INTO `tb_user_login_failure` (tb_user_id, seq, created_at) VALUES (?, 1, UTC_TIMESTAMP())', [PROBE_ID_BASE + 12],
    e => e?.errno === 1452 || String(e?.code) === 'ER_NO_REFERENCED_ROW_2')
  const nl = insertSql({ ...baseRow(13), password_hash: VALID_HASH + '\n' })
  await expectRefused(conn, 'hash com quebra de linha', nl.sql, nl.params, e => isCheckViolationOf(e, 'ck_user_credential_password_hash'))
  const ctl = insertSql({ ...baseRow(14), login_email: 'ctl@boot.invalid\t' })
  await expectRefused(conn, 'e-mail de login com caractere de controle', ctl.sql, ctl.params, e => isCheckViolationOf(e, 'ck_user_credential_login_email'))

  // re-gate adversarial (achados 3 e 4): o UPDATE também carimba; o dono não muda
  await assertStamped(conn, 'UPDATE `tb_user_credential` SET updated_at = NULL WHERE tb_user_id = ?', [a.tb_user_id],
    'SELECT updated_at FROM `tb_user_credential` WHERE tb_user_id = ?', [a.tb_user_id], 'o UPDATE da credencial (trg_user_credential_bu)')
  await expectRefused(conn, 'trocar o dono da credencial', 'UPDATE `tb_user_credential` SET tb_user_id = ? WHERE tb_user_id = ?',
    [PROBE_ID_BASE + 15, a.tb_user_id], isTrigger)

  // re-gate (N3 e adversarial 1): na conta da APLICAÇÃO, ligar a variável da sessão do ato não dispensa o carimbo
  const [[who]] = await conn.query<any[]>("SELECT SUBSTRING_INDEX(USER(), '@', 1) AS u")
  // 3ª rodada do socrático (B): em produção o serviço SÓ roda com a conta `auth_api` — outra conta escaparia do carimbo pela variável
  if (process.env.NODE_ENV === 'production' && String(who.u) !== 'auth_api') {
    throw new Error(`Em produção a auth-api conecta com a conta auth_api (veio '${String(who.u)}') — os gatilhos da 002 só prendem essa conta`)
  }
  if (String(who.u) === 'auth_api') {
    await conn.query('SET @auth_credential_resync = 1')
    try {
      await assertStamped(conn, 'UPDATE `tb_user_credential` SET updated_at = NULL WHERE tb_user_id = ?', [a.tb_user_id],
        'SELECT updated_at FROM `tb_user_credential` WHERE tb_user_id = ?', [a.tb_user_id], 'o UPDATE da conta da aplicação com a variável do ato ligada')
      // AUTH.E2.P7.T8: a variável do ato não abre o registro da cópia à conta da aplicação (lista positiva da 005)
      await expectRefused(conn, 'gravar o registro da cópia pela conta da aplicação com a variável do ato ligada', CHILD_COPY_PROBE_SQL,
        [a.tb_user_id], isTrigger)
    } finally {
      // (E) a variável nunca volta ao pool ligada: se não desligar, a conexão é destruída
      try { await conn.query('SET @auth_credential_resync = NULL') } catch { (conn as PoolConnection & { destroy?: () => void }).destroy?.(); throw new Error('não desliguei a variável da sonda — conexão destruída') }
    }
  }

  // as filhas: o código de troca carimba e não muda de dono; nenhuma filha se apaga
  await conn.query('INSERT INTO `tb_user_password_reset` (tb_user_id, seq, code_hmac, created_at) VALUES (?, 1, ?, UTC_TIMESTAMP())',
    [a.tb_user_id, '0'.repeat(64)])
  await assertStamped(conn, 'UPDATE `tb_user_password_reset` SET failed_attempts = 1, updated_at = NULL WHERE tb_user_id = ? AND seq = 1', [a.tb_user_id],
    'SELECT updated_at FROM `tb_user_password_reset` WHERE tb_user_id = ? AND seq = 1', [a.tb_user_id], 'o UPDATE do código de troca (trg_user_password_reset_bu)')
  await expectRefused(conn, 'mudar o seq do código de troca', 'UPDATE `tb_user_password_reset` SET seq = 2 WHERE tb_user_id = ? AND seq = 1',
    [a.tb_user_id], isTrigger)
  await conn.query('INSERT INTO `tb_user_password_reset_notice` (tb_user_id, seq, kind, created_at) VALUES (?, 1, \'E\', UTC_TIMESTAMP())', [a.tb_user_id])
  await conn.query('INSERT INTO `tb_user_login_failure` (tb_user_id, seq, created_at) VALUES (?, 1, UTC_TIMESTAMP())', [a.tb_user_id])
  await conn.query('INSERT INTO `tb_user_login_block_notice` (tb_user_id, seq, created_at) VALUES (?, 1, UTC_TIMESTAMP())', [a.tb_user_id])
  for (const t of ['tb_user_password_reset', 'tb_user_password_reset_notice', 'tb_user_login_failure', 'tb_user_login_block_notice']) {
    await expectRefused(conn, `apagar ${t}`, `DELETE FROM \`${t}\` WHERE tb_user_id = ?`, [a.tb_user_id], isTrigger)
  }
  // AUTH.E2.P7.T8 (005): o registro do que o ato copiou — só o ato grava
  await expectRefused(conn, 'gravar o registro da cópia fora do ato', CHILD_COPY_PROBE_SQL, [a.tb_user_id], isTrigger)
}

const CHILD_COPY_PROBE_SQL =
  "INSERT INTO `tb_credential_act_child_copy` (tb_user_id, kind, seq, created_at) VALUES (?, 'C', 1, UTC_TIMESTAMP())"

async function assertStamped(conn: PoolConnection, write: string, wp: unknown[], read: string, rp: unknown[], what: string): Promise<void> {
  await conn.query(write, wp)
  const [rows] = await conn.query<any[]>(read, rp)
  if (!rows[0] || rows[0].updated_at === null) throw new Error(`${what} NÃO foi carimbado (updated_at NULL) — falta o gatilho de carimbo da 002`)
}
