// Origem: `setes-api/src/modules/auth/auth.repository.ts`.
// CÓPIA GÊMEA DE TRANSIÇÃO — morre no setes-api na janela (AUTH.E2.P7.T4).
// Adaptação (auth-api:AUTH.E2.P3, regras 1 e 2 da ficha; D-AU5/D-AU11/D-AU15):
//  - a SENHA mora em `auth_api.tb_user_credential` (`password_hash`); o e-mail de login é o `login_email` da credencial (não se lê mais
//    `tb_entity_has_mailing`); buscar a conta = credencial VIVA pelo e-mail (`login_email_live = ?`) + `tb_user` central (o ATOR: active,
//    deleted). Conta sem linha de credencial não é achada pelo e-mail (a mesma recusa neutra).
//  - a TRAVA do julgamento é a LINHA DA CREDENCIAL (`FOR UPDATE WAIT 5`); o `active` do ator é lido logo depois, sob ela.
//  - as quatro filhas são do `auth_api` (sem qualificador de banco); o `seq` MAX+1 por usuário é sob a trava da credencial.
//  - a auth-api NUNCA escreve `tb_user` central; em `setes_central` só LÊ, e escreve só o ACEITE do convite (`tb_institution_has_user`:
//    active, accepted_at, updated_at). O nome do banco central vem de `central()` (validado — `src/db/central.ts`).
import { PoolConnection, ResultSetHeader } from 'mysql2/promise'
import pool from '../db/connection'
import { central } from '../db/central'
import { readAccessWriteCutover } from '../access-write/with-access-write'
import { isLockWaitSupported } from '../db/contention'
import { passwordSetAt, PASSWORD_AUTHOR_OWNER, PASSWORD_AUTHOR_OPERATOR, PasswordAuthorRole } from '../credential/password'

export interface AuthUser {
  id:       number
  password: string | null
  active:   string
  /** o e-mail de login COMO GRAVADO na credencial — entra no HMAC do código de troca de senha */
  loginEmail: string
}

export interface UserInstitution {
  institutionId: number
  schemaName:    string
  name:          string
  profile:       string | null
}

/**
 * A conta pelo e-mail de LOGIN (D-AU5): a credencial VIVA com esse e-mail (`login_email_live` — UNIQUE entre vivas, colação da coluna)
 * e o ATOR central não excluído. Sem credencial = não achada (a recusa neutra de sempre).
 */
export async function findUserByEmail(email: string): Promise<AuthUser | null> {
  const [rows] = await pool.query<any[]>(
    `SELECT c.tb_user_id AS id, c.password_hash AS password, u.active, c.login_email AS loginEmail
       FROM tb_user_credential c
       INNER JOIN ${central()}.tb_user u ON (u.id = c.tb_user_id)
      WHERE c.login_email_live = ?
        AND u.deleted = 'N'
      ORDER BY c.tb_user_id
      LIMIT 1`,
    [email]
  )
  if (!rows.length) return null
  return { id: Number(rows[0].id), password: rows[0].password, active: rows[0].active, loginEmail: String(rows[0].loginEmail ?? '') }
}

/**
 * A conta do titular pelo ID ("minha senha" — CONV.E2.P5): o titular vem do TOKEN, nunca do corpo. A mesma forma do `findUserByEmail`
 * (o e-mail é o de LOGIN da credencial — é para ele que o código vai).
 */
export async function findAuthUserById(userId: number): Promise<AuthUser | null> {
  const [rows] = await pool.query<any[]>(
    `SELECT c.tb_user_id AS id, c.password_hash AS password, u.active, c.login_email AS loginEmail
       FROM tb_user_credential c
       INNER JOIN ${central()}.tb_user u ON (u.id = c.tb_user_id)
      WHERE c.tb_user_id = ? AND c.deleted = 'N'
        AND u.deleted = 'N'
      LIMIT 1`,
    [userId]
  )
  if (!rows.length) return null
  return { id: Number(rows[0].id), password: rows[0].password, active: rows[0].active, loginEmail: String(rows[0].loginEmail ?? '') }
}

// Institutions ativas do usuário: o vínculo VIVO e o PERFIL saem da `vw_user_link` (o ÚNICO intérprete de `tb_institution_has_user.kind`).
// Dentro de transação aberta, chame com a CONEXÃO da transação (`q`) — pedir uma 2ª conexão ao pool segurando a 1ª (e a trava da credencial)
// trava o pool inteiro com N logins certos simultâneos (conhecimento negativo, gates das Ondas 1+2).
export async function getInstitutionsForUser(
  userId: number, q: { query: (sql: string, params?: any[]) => Promise<any> } = pool,
): Promise<UserInstitution[]> {
  const C = central()
  const [rows] = await (q as typeof pool).query<any[]>(
    `SELECT l.tb_institution_id AS institutionId, l.schema_name AS schemaName, e.nick_trade AS name, l.profile
     FROM ${C}.vw_user_link l
       INNER JOIN ${C}.tb_entity e ON (e.id = l.tb_institution_id)
     WHERE l.tb_user_id = ?`,
    [userId]
  )
  return rows.map((r: any) => ({
    institutionId: Number(r.institutionId),
    schemaName:    r.schemaName,
    name:          r.name,
    profile:       r.profile,
  }))
}

// ---------------------------------------------------------------------
// O PEDIDO DE TROCA DE SENHA e os outros fatos da credencial (Q-PV38/D-PV13; sql/67 e sql/74 — agora filhas da credencial no `auth_api`).
// Protocolo de trava (PADROES §9 regras 12 e 13): o SERIALIZADOR é a linha da CREDENCIAL (ela EXISTE — trava de REGISTRO), tomada como 1º
// statement de toda transação, ANTES de qualquer leitura consistente. As leituras das filhas DELE são CONSISTENTES, sem FOR UPDATE (nada de
// trava de intervalo na fronteira com o usuário vizinho); as gravações são pela PK. O `seq` é MAX+1 POR USUÁRIO, nunca global.
// ---------------------------------------------------------------------

export interface LockedUser {
  id:       number
  /** `active` do ATOR central (lido sob a trava da credencial) */
  active:   string
  /** hash atual da senha (entra no HMAC do código — trocar a senha invalida o código aberto); null = sem credencial viva */
  password: string | null
  /** D-UC19: o PAPEL de quem definiu a senha vigente, lido na MESMA linha travada (NULL = desconhecido ou sem credencial) */
  passwordAuthorRole: PasswordAuthorRole | null
  /** o e-mail de login da credencial travada (null = sem credencial viva) */
  loginEmail: string | null
}

/** Espera máxima pela trava da credencial: as rotas são PÚBLICAS — quem espera mais recebe 1205 (resposta neutra), nunca prende o pool. */
export const CREDENTIAL_LOCK_WAIT_SECONDS = 5

/**
 * O SERIALIZADOR de TODO fato da credencial (parecer do guardião, §P.3): 1º lock de toda transação do pedido de troca de senha, do login
 * (D-EA2) e do script do Super — A LINHA DA CREDENCIAL (`tb_user_credential`, viva). Depois dela, o ATOR central (`tb_user`, não excluído:
 * null = excluído/inexistente). Credencial ausente com ator vivo = `password: null` ('sem credencial').
 */
export async function lockUserCredential(conn: PoolConnection, userId: number): Promise<LockedUser | null> {
  const wait = isLockWaitSupported() ? ` WAIT ${CREDENTIAL_LOCK_WAIT_SECONDS}` : ''
  const [cred] = await conn.query<any[]>(
    `SELECT password_hash, password_author_role, login_email FROM tb_user_credential
      WHERE tb_user_id = ? AND deleted = 'N' FOR UPDATE${wait}`,
    [userId]
  )
  const [actor] = await conn.query<any[]>(
    `SELECT id, active FROM ${central()}.tb_user WHERE id = ? AND deleted = 'N'`,
    [userId]
  )
  if (!actor.length) return null
  const c = cred[0]
  return {
    id: Number(actor[0].id), active: String(actor[0].active),
    password: c?.password_hash ?? null,
    passwordAuthorRole: (c?.password_author_role ?? null) as PasswordAuthorRole | null,
    loginEmail: c?.login_email ?? null,
  }
}

/** D-UC19/D-UC23: há convite PENDENTE desta conta? (pela conexão da transação do login, com a credencial travada) */
export async function hasPendingInvites(conn: PoolConnection, userId: number): Promise<boolean> {
  const [rows] = await conn.query<any[]>(
    `SELECT 1 FROM ${central()}.tb_institution_has_user
      WHERE tb_user_id = ? AND deleted = 'N'
        AND invited_at IS NOT NULL AND accepted_at IS NULL AND invite_withdrawn_at IS NULL
      LIMIT 1`,
    [userId]
  )
  return rows.length > 0
}

/**
 * O ACEITE do convite pelo LOGIN do titular (CONV.E2.P3 — D-UC12, D-UC14, D-UC15, A-UC8; script central 75). Roda na transação do login,
 * DEPOIS da senha certa e da credencial ativa, com a credencial já travada e pela MESMA conexão. Cada aceite é um UPDATE pela PK com o filtro
 * do PENDENTE (um convite retirado no meio do caminho não é aceito; o write-once de `accepted_at` fica no filtro). O aceite fica SEMPRE
 * depois do convite (no mínimo 1 s). Só com o fato da janela gravado (D-AU31).
 */
export async function acceptPendingInvites(conn: PoolConnection, userId: number): Promise<number[]> {
  // D-AU31 (auth-api:AUTH.E2.P4): o aceite é escrita de acesso — lê o FATO DA JANELA travando, pela conexão da transação do login, antes do
  // UPDATE; sem o fato não aceita nada e o login segue (o convite fica pendente). Sem exceção à PADROES §11 regra 10.
  if (await readAccessWriteCutover(conn) === null) return []
  const C = central()
  const [rows] = await conn.query<any[]>(
    `SELECT tb_institution_id AS institutionId
       FROM ${C}.tb_institution_has_user
      WHERE tb_user_id = ? AND deleted = 'N'
        AND invited_at IS NOT NULL AND accepted_at IS NULL AND invite_withdrawn_at IS NULL`,
    [userId]
  )
  const accepted: number[] = []
  for (const r of rows as any[]) {
    const institutionId = Number(r.institutionId)
    const [res] = await conn.query<ResultSetHeader>(
      `UPDATE ${C}.tb_institution_has_user
          SET active = 'S', accepted_at = GREATEST(NOW(), invited_at + INTERVAL 1 SECOND), updated_at = NOW()
        WHERE tb_institution_id = ? AND tb_user_id = ? AND deleted = 'N'
          AND invited_at IS NOT NULL AND accepted_at IS NULL AND invite_withdrawn_at IS NULL`,
      [institutionId, userId]
    )
    if (Number(res?.affectedRows ?? 0) === 1) accepted.push(institutionId)
  }
  return accepted
}

export interface PasswordResetIssueCount {
  lastHour: number
  lastDay:  number
}

/** Códigos emitidos na última hora e nas últimas 24 h (TODA linha — o teto é de EMISSÕES). Sob a trava da credencial. */
export async function countPasswordResetsIssued(conn: PoolConnection, userId: number): Promise<PasswordResetIssueCount> {
  const [rows] = await conn.query<any[]>(
    `SELECT COALESCE(SUM(created_at > NOW() - INTERVAL 1 HOUR), 0) AS lastHour,
            COUNT(*) AS lastDay
       FROM tb_user_password_reset
      WHERE tb_user_id = ? AND created_at > NOW() - INTERVAL 24 HOUR`,
    [userId]
  )
  return { lastHour: Number(rows[0]?.lastHour ?? 0), lastDay: Number(rows[0]?.lastDay ?? 0) }
}

/** O próximo `seq` do usuário (MAX+1 sob a trava da credencial — leitura consistente). */
export async function nextPasswordResetSeq(conn: PoolConnection, userId: number): Promise<number> {
  const [rows] = await conn.query<any[]>(
    `SELECT COALESCE(MAX(seq), 0) + 1 AS nextSeq FROM tb_user_password_reset WHERE tb_user_id = ?`,
    [userId]
  )
  return Number(rows[0]?.nextSeq ?? 1)
}

export async function insertPasswordReset(conn: PoolConnection, userId: number, seq: number, codeHmac: string): Promise<void> {
  await conn.query(
    `INSERT INTO tb_user_password_reset
       (tb_user_id, seq, code_hmac, failed_attempts, used_at, created_at, updated_at, deleted)
     VALUES (?, ?, ?, 0, NULL, NOW(), NOW(), 'N')`,
    [userId, seq, codeHmac]
  )
}

export interface CurrentPasswordReset {
  seq:            number
  codeHmac:       string
  failedAttempts: number
  /** used_at IS NULL e não soft-deletada */
  open:           boolean
  /** created_at dentro do prazo (julgado pelo relógio do banco, em UTC) */
  fresh:          boolean
}

/** O código VIGENTE do usuário = o de MAIOR `seq` (não filtra `deleted`/`used_at`: um mais velho nunca ressuscita). */
export async function readCurrentPasswordReset(
  conn: PoolConnection, userId: number, ttlMinutes: number,
): Promise<CurrentPasswordReset | null> {
  const [rows] = await conn.query<any[]>(
    `SELECT seq, code_hmac AS codeHmac, failed_attempts AS failedAttempts,
            (used_at IS NULL AND deleted = 'N') AS isOpen,
            (created_at > NOW() - INTERVAL ? MINUTE) AS isFresh
       FROM tb_user_password_reset
      WHERE tb_user_id = ?
      ORDER BY seq DESC LIMIT 1`,
    [ttlMinutes, userId]
  )
  if (!rows.length) return null
  return {
    seq:            Number(rows[0].seq),
    codeHmac:       String(rows[0].codeHmac),
    failedAttempts: Number(rows[0].failedAttempts ?? 0),
    open:           Number(rows[0].isOpen) === 1,
    fresh:          Number(rows[0].isFresh) === 1,
  }
}

/** Conta uma tentativa ERRADA contra o código vigente (o esgotamento é derivado de failed_attempts ≥ teto). */
export async function recordFailedPasswordResetAttempt(conn: PoolConnection, userId: number, seq: number): Promise<void> {
  await conn.query(
    `UPDATE tb_user_password_reset
        SET failed_attempts = failed_attempts + 1, updated_at = NOW()
      WHERE tb_user_id = ? AND seq = ?`,
    [userId, seq]
  )
}

/** O único fato depois da emissão: o USO (write-once — `used_at IS NULL` na própria gravação). */
export async function markPasswordResetUsed(conn: PoolConnection, userId: number, seq: number): Promise<void> {
  await conn.query(
    `UPDATE tb_user_password_reset
        SET used_at = NOW(), updated_at = NOW()
      WHERE tb_user_id = ? AND seq = ? AND used_at IS NULL`,
    [userId, seq]
  )
}

// D-RS4: o AVISO AO DONO DA CONTA (`tb_user_password_reset_notice`) — vaga da hora lida e tomada sob a trava da credencial.
export type PasswordResetNoticeKind = 'E' | 'C'

/** Janela da coalescência: no máximo UM aviso por conta por hora (D-RS4). */
export const PASSWORD_RESET_NOTICE_WINDOW_MINUTES = 60

export async function hasRecentPasswordResetNotice(conn: PoolConnection, userId: number, windowMinutes = PASSWORD_RESET_NOTICE_WINDOW_MINUTES): Promise<boolean> {
  const [rows] = await conn.query<any[]>(
    `SELECT EXISTS(SELECT 1 FROM tb_user_password_reset_notice
                    WHERE tb_user_id = ? AND created_at > NOW() - INTERVAL ? MINUTE) AS recent`,
    [userId, windowMinutes]
  )
  return Number(rows[0]?.recent ?? 0) === 1
}

/** Toma a vaga da hora: INSERT pela PK com seq = MAX+1 POR USUÁRIO (sob a trava da credencial). */
export async function insertPasswordResetNotice(conn: PoolConnection, userId: number, kind: PasswordResetNoticeKind): Promise<number> {
  const [rows] = await conn.query<any[]>(
    `SELECT COALESCE(MAX(seq), 0) + 1 AS nextSeq FROM tb_user_password_reset_notice WHERE tb_user_id = ?`,
    [userId]
  )
  const seq = Number(rows[0]?.nextSeq ?? 1)
  await conn.query(
    `INSERT INTO tb_user_password_reset_notice (tb_user_id, seq, kind, created_at, updated_at, deleted)
     VALUES (?, ?, ?, NOW(), NOW(), 'N')`,
    [userId, seq, kind]
  )
  return seq
}

/**
 * DEFINIR a senha (troca com código, "minha senha", script do Super): grava na CREDENCIAL o hash, o instante T (D-EA7 — o par hash × T) e o
 * PAPEL de quem a definiu (D-UC19), no MESMO comando. Não há `activation_key` na credencial. O papel vai como LITERAL conferido aqui.
 * Nunca toca `setes_central.tb_user` (nada de dual-write — parecer do guardião no P3).
 */
export async function updatePassword(
  conn: PoolConnection, userId: number, passwordHash: string, author: typeof PASSWORD_AUTHOR_OWNER | typeof PASSWORD_AUTHOR_OPERATOR,
): Promise<void> {
  if (author !== PASSWORD_AUTHOR_OWNER && author !== PASSWORD_AUTHOR_OPERATOR) throw new Error(`papel de senha inválido: ${String(author)}`)
  const [res] = await conn.query<ResultSetHeader>(
    `UPDATE tb_user_credential SET password_hash = ?, password_set_at = ?, password_author_role = '${author}',
            updated_at = UTC_TIMESTAMP() WHERE tb_user_id = ? AND deleted = 'N'`,
    [passwordHash, passwordSetAt(), userId]
  )
  // gate socrático do P3 (L3): a credencial travada TEM de receber a senha — 0 linhas (sumiu entre a trava e a escrita) nunca vira "trocada"
  if (Number(res?.affectedRows ?? 0) !== 1) throw new Error(`a senha não foi gravada na credencial ${userId} (affectedRows ${res?.affectedRows})`)
}

/**
 * D-EA9/D-EA18: a REGRAVAÇÃO do hash no login certo (MD5 legado → scrypt; peso antigo → vigente) — NÃO grava `password_set_at` (não é senha
 * nova — não derruba sessão) nem o papel. Compare-and-set: só regrava se o valor gravado ainda é o CONFERIDO (a coluna já é `ascii_bin` —
 * a comparação é binária sem `BINARY`). Devolve se regravou. (O gatilho da credencial carimba `updated_at` em toda escrita — migration 002.)
 */
export async function rehashPassword(
  conn: PoolConnection, userId: number, checkedHash: string, newHash: string,
): Promise<boolean> {
  const [res] = await conn.query<ResultSetHeader>(
    `UPDATE tb_user_credential SET password_hash = ? WHERE tb_user_id = ? AND deleted = 'N' AND password_hash = ?`,
    [newHash, userId, checkedHash]
  )
  return (res as Partial<ResultSetHeader> | undefined)?.affectedRows === 1
}

// D-EA1/D-EA2: a FALHA DE LOGIN (`tb_user_login_failure`) — o BLOQUEIO é DERIVADO (10+ na janela deslizante de 15 min). A leitura que
// decide conta TODA linha (nem `deleted` nem `password_set_at` entram — soft delete e troca de senha NÃO desbloqueiam).

/** D-EA1: falhas na janela que bloqueiam a conta. */
export const LOGIN_MAX_FAILURES = 10
/** D-EA1: a janela DESLIZANTE (minutos). */
export const LOGIN_FAILURE_WINDOW_MINUTES = 15
/** D-EA3/D-EA15: no máximo UM aviso de bloqueio por conta por hora. */
export const LOGIN_BLOCK_NOTICE_WINDOW_MINUTES = 60

/** Falhas na janela. Com `conn` = a leitura que DECIDE, sob a trava; sem `conn` = o PRÉ-FILTRO, fora de transação (A-EA2). */
export async function countLoginFailuresInWindow(userId: number, conn?: PoolConnection): Promise<number> {
  const [rows] = await (conn ?? pool).query<any[]>(
    `SELECT COUNT(*) AS n FROM tb_user_login_failure
      WHERE tb_user_id = ? AND created_at > NOW() - INTERVAL ${LOGIN_FAILURE_WINDOW_MINUTES} MINUTE`,
    [userId]
  )
  return Number(rows[0]?.n ?? 0)
}

/** Grava a falha (seq = MAX+1 POR USUÁRIO, sob a trava da credencial). */
export async function insertLoginFailure(conn: PoolConnection, userId: number): Promise<number> {
  const [rows] = await conn.query<any[]>(
    `SELECT COALESCE(MAX(seq), 0) + 1 AS nextSeq FROM tb_user_login_failure WHERE tb_user_id = ?`,
    [userId]
  )
  const seq = Number(rows[0]?.nextSeq ?? 1)
  await conn.query(
    `INSERT INTO tb_user_login_failure (tb_user_id, seq, created_at, updated_at, deleted)
     VALUES (?, ?, NOW(), NOW(), 'N')`,
    [userId, seq]
  )
  return seq
}

export async function hasRecentLoginBlockNotice(conn: PoolConnection, userId: number): Promise<boolean> {
  const [rows] = await conn.query<any[]>(
    `SELECT EXISTS(SELECT 1 FROM tb_user_login_block_notice
                    WHERE tb_user_id = ? AND created_at > NOW() - INTERVAL ? MINUTE) AS recent`,
    [userId, LOGIN_BLOCK_NOTICE_WINDOW_MINUTES]
  )
  return Number(rows[0]?.recent ?? 0) === 1
}

export async function insertLoginBlockNotice(conn: PoolConnection, userId: number): Promise<number> {
  const [rows] = await conn.query<any[]>(
    `SELECT COALESCE(MAX(seq), 0) + 1 AS nextSeq FROM tb_user_login_block_notice WHERE tb_user_id = ?`,
    [userId]
  )
  const seq = Number(rows[0]?.nextSeq ?? 1)
  await conn.query(
    `INSERT INTO tb_user_login_block_notice (tb_user_id, seq, created_at, updated_at, deleted)
     VALUES (?, ?, NOW(), NOW(), 'N')`,
    [userId, seq]
  )
  return seq
}

/** Um fato da credencial que o boot confere pelas colunas. */
interface CredentialFactTable { table: string; columns: string; ref: string }

async function assertCredentialFactTables(list: readonly CredentialFactTable[]): Promise<string> {
  for (const { table, columns, ref } of list) {
    try {
      await pool.query(`SELECT ${columns} FROM ${table} LIMIT 0`)
    } catch (err: any) {
      if (err?.errno === 1146 || err?.code === 'ER_NO_SUCH_TABLE' || err?.errno === 1054 || err?.code === 'ER_BAD_FIELD_ERROR') {
        throw new Error(`auth_api.${table} ausente ou incompleta — a migration 002 não rodou neste banco (${ref})`)
      }
      throw err
    }
  }
  return 'ok'
}

/** Boot: a credencial e as duas tabelas do pedido de troca (Q-PV38/D-RS4). */
export async function assertPasswordResetSchema(): Promise<string> {
  return assertCredentialFactTables([
    { table: 'tb_user_credential', columns: 'tb_user_id, login_email, login_email_live, password_hash, password_set_at, password_author_role, deleted',
      ref: 'D-AU5' },
    { table: 'tb_user_password_reset', columns: 'tb_user_id, seq, code_hmac, failed_attempts, used_at, created_at, deleted', ref: 'Q-PV38' },
    { table: 'tb_user_password_reset_notice', columns: 'tb_user_id, seq, kind, created_at, deleted', ref: 'D-RS4' },
  ])
}

/** Boot (D-EA2/D-EA3): as duas tabelas do limite por conta. */
export async function assertLoginLockSchema(): Promise<string> {
  return assertCredentialFactTables([
    { table: 'tb_user_login_failure', columns: 'tb_user_id, seq, created_at, deleted', ref: 'D-EA2' },
    { table: 'tb_user_login_block_notice', columns: 'tb_user_id, seq, created_at, deleted', ref: 'D-EA3/D-EA14' },
  ])
}
