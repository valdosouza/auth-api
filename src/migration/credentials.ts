import type { Connection } from 'mysql2/promise'
import { MIGRATION_ACCOUNT } from '../db/migration-account'
import { migrationTriggerSpecs, tableGuardProblems } from '../access-write/cutover-probe'

/**
 * O ATO da credencial (auth-api:AUTH.E2.P2; D-AU5, D-AU11, D-AU15; PADROES_BANCO §11 regra 10): copia a credencial e as filhas do banco
 * central do produto (origem — `setes_central`) para o `auth_api` (destino), numa transação ÚNICA de uma conexão que alcança os dois
 * bancos (mesma instância — D-F9): a da conta de MIGRAÇÃO `auth_api_migration` (AUTH.E2.P7.T7, D-AU50 (2) — a única conta da auth-api que
 * lê `tb_user.password`; outra conta é recusada pelo `CURRENT_USER()` antes de qualquer leitura). Roda de verdade só na janela da A2
 * (AUTH.E2.P7), com o setes-api parado.
 *
 *  - O 1º comando TRAVA as linhas da origem (FOR UPDATE) — o retrato do REPEATABLE READ nasce depois da trava (§9 regra 2).
 *    ⚠️ O ENSAIO (padrão) trava igual: rodado contra o `setes_central` com o setes-api no ar, segura logins e recuperações enquanto dura.
 *  - CENSO que falha alto, dizendo só o id: conta com senha e 0 ou 2+ e-mails de login; o mesmo e-mail de login em 2+ contas VIVAS
 *    (conferido NO BANCO, na colação do destino — `utf8mb4_unicode_ci` iguala caixa, acento e espaço final); hash fora do formato da
 *    casa; `deleted` fora de S/N. A regra de hoje do login ("ORDER BY u.id, m.id LIMIT 1") escolhia calada diante do dado anômalo.
 *  - Só migra o que muda de casa (filtro POSITIVO): contas com senha (vivas e excluídas — D-AU15) e as filhas DELAS.
 *  - Cópia BYTE A BYTE de hash, e-mail e `seq` (o HMAC do código aberto assina os três) e das datas (`dateStrings`, sem conversão).
 *  - RE-SINCRONIA idempotente enquanto a auth-api NÃO escreve (gate socrático do P2, achado 1):
 *      · credencial: nos campos mutáveis a origem vence; o e-mail de login (imutável — D-UC1) que mudou FALHA; a CERCA é o `updated_at`
 *        do destino — o ato grava NULL (exceção documentada ao §3: "a linha ainda é cópia"), e o GATILHO da 002 carimba toda outra
 *        escrita (P3/P4, rehash do login, qualquer bug) — não depende da disciplina do escritor: `updated_at` preenchido = FALHA ALTO;
 *        a sessão do ato é a única que liga `@auth_credential_resync` (cerca de código em sql-fence.test.ts);
 *      · código de troca: só ANDA para frente — `failed_attempts` não diminui, `used_at` é write-once; `code_hmac` e `created_at` são
 *        imutáveis; destino à frente da origem = a auth-api escreveu = FALHA ALTO;
 *      · falhas de login e avisos: fatos imutáveis — qualquer divergência = FALHA ALTO;
 *      · linha do destino sem par na origem = FALHA ALTO.
 *  - Erro do motor nas escritas sai só com o id e o código do erro (o ER_DUP_ENTRY do MySQL traria o e-mail na mensagem).
 */

export const CHILD_TABLES = ['tb_user_password_reset', 'tb_user_password_reset_notice', 'tb_user_login_failure', 'tb_user_login_block_notice'] as const
export type ChildTable = typeof CHILD_TABLES[number]

/**
 * A letra de cada filha no REGISTRO do que o ato copiou (`tb_credential_act_child_copy`, migration 005 — auth-api:AUTH.E2.P7.T8, D-AU24,
 * D-AU58; parecer do guardião de 2026-12-15): os nomes que a 004 já usa (código de troca, aviso de troca, falha de login, aviso de bloqueio).
 */
export const CHILD_COPY_KIND: Readonly<Record<ChildTable, 'C' | 'A' | 'F' | 'B'>> = Object.freeze({
  tb_user_password_reset: 'C', tb_user_password_reset_notice: 'A', tb_user_login_failure: 'F', tb_user_login_block_notice: 'B',
})
export const CHILD_COPY_TABLE = 'tb_credential_act_child_copy'
export const CHILD_COPY_MIGRATION_FILE = '005_credential_act_child_copy.sql'
export const CHILD_COPY_CHECKS: readonly string[] = Object.freeze([
  'ck_credential_act_child_copy_deleted', 'ck_credential_act_child_copy_kind', 'ck_credential_act_child_copy_seq', 'ck_credential_act_child_copy_user_id',
])

/** Colunas copiadas de cada filha (todas — mesma forma nos dois bancos); a PK é (tb_user_id, seq). */
export const CHILD_COLUMNS: Record<ChildTable, readonly string[]> = {
  tb_user_password_reset:        ['tb_user_id', 'seq', 'code_hmac', 'failed_attempts', 'used_at', 'created_at', 'updated_at', 'deleted'],
  tb_user_password_reset_notice: ['tb_user_id', 'seq', 'kind', 'created_at', 'updated_at', 'deleted'],
  tb_user_login_failure:         ['tb_user_id', 'seq', 'created_at', 'updated_at', 'deleted'],
  tb_user_login_block_notice:    ['tb_user_id', 'seq', 'created_at', 'updated_at', 'deleted'],
}

/**
 * O que o ato LÊ no central (escolha 13 da ficha do P7): a fonte das leituras (`credentialActReads`) e do GRANT por coluna da conta de
 * migração (`ops/grants.sql` §1b; cerca `central-grant-fence.test.ts`). Molde `CENTRAL_READS` (`src/login/central-readiness.ts`).
 */
export const CREDENTIAL_ACT_READS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  tb_user:               ['id', 'password', 'password_set_at', 'password_author_role', 'deleted'],
  tb_entity_has_mailing: ['tb_entity_id', 'tb_mailing_id', 'tb_mailing_group_id', 'deleted'],
  tb_mailing:            ['id', 'email', 'deleted'],
  ...CHILD_COLUMNS,
})

export interface CredentialActReads {
  users: string
  mails: string
  duplicates: string
  children: Record<ChildTable, string>
}

/**
 * O SQL das leituras do ato na origem [src] (já entre crases), com as MESMAS travas do ato. [probe] põe `LIMIT 0` antes da trava: o
 * `npm run test:grants` roda as leituras pela conta de migração no `setes_central` do dev, numa transação desfeita, sem ler linha — a falta
 * de permissão aparece antes da janela.
 */
export function credentialActReads(src: string, probe = false): CredentialActReads {
  const lim = probe ? ' LIMIT 0' : ''
  const cols = (t: string) => CREDENTIAL_ACT_READS[t].map(c => `\`${c}\``).join(', ')
  return {
    users: `SELECT ${cols('tb_user')} FROM ${src}.\`tb_user\`
        WHERE \`password\` IS NOT NULL ORDER BY \`id\`${lim} FOR UPDATE`,
    mails: `SELECT ehm.\`tb_entity_id\` AS id, m.\`email\`
           FROM ${src}.\`tb_entity_has_mailing\` ehm
           JOIN ${src}.\`tb_mailing\` m ON (m.\`id\` = ehm.\`tb_mailing_id\`)
          WHERE ehm.\`tb_mailing_group_id\` = 2 AND ehm.\`deleted\` = 'N' AND m.\`deleted\` = 'N' AND ehm.\`tb_entity_id\` IN (?)
          ORDER BY ehm.\`tb_entity_id\`, m.\`id\`${lim}
          LOCK IN SHARE MODE`,
    // duplicidade entre VIVAS na colação do destino (caixa, acento, espaço final) — o banco decide, não o JavaScript
    duplicates: `SELECT GROUP_CONCAT(DISTINCT u.\`id\` ORDER BY u.\`id\`) AS ids
           FROM ${src}.\`tb_user\` u
           JOIN ${src}.\`tb_entity_has_mailing\` ehm ON (ehm.\`tb_entity_id\` = u.\`id\`)
           JOIN ${src}.\`tb_mailing\` m ON (m.\`id\` = ehm.\`tb_mailing_id\`)
          WHERE u.\`password\` IS NOT NULL AND u.\`deleted\` = 'N'
            AND ehm.\`tb_mailing_group_id\` = 2 AND ehm.\`deleted\` = 'N' AND m.\`deleted\` = 'N'
          GROUP BY CONVERT(m.\`email\` USING utf8mb4) COLLATE utf8mb4_unicode_ci
         HAVING COUNT(DISTINCT u.\`id\`) > 1${lim}`,
    children: Object.fromEntries(CHILD_TABLES.map(t => [t,
      `SELECT ${cols(t)} FROM ${src}.\`${t}\` ORDER BY \`tb_user_id\`, \`seq\`${lim} FOR UPDATE`])) as Record<ChildTable, string>,
  }
}

export const HASH_SHAPE = /^(scrypt\$N=[0-9]{1,7},r=[0-9]{1,2},p=[0-9]{1,2}\$[A-Za-z0-9+/]{22}==\$[A-Za-z0-9+/]{43}=|[0-9A-Fa-f]{32})$/

export const SOURCE_DB_RE = /^(setes_central|auth_api_adv[a-z0-9_]*)$/
export const TARGET_DB_RE = /^(auth_api|auth_api_adv[a-z0-9_]*)$/

/** Origem e destino formam par: o central real só copia para o `auth_api` real, e o gêmeo para o gêmeo (gate A1 do P7). */
export function sourceTargetProblem(sourceDb: string, targetDb: string): string | null {
  if (!SOURCE_DB_RE.test(sourceDb)) return `Banco de origem inválido: ${sourceDb}`
  if (!TARGET_DB_RE.test(targetDb)) return `Banco de destino inválido: ${targetDb}`
  if ((sourceDb === 'setes_central') !== (targetDb === 'auth_api')) {
    return `Origem e destino não formam par: ${sourceDb} × ${targetDb} (o central real só copia para o auth_api real, e o gêmeo para o gêmeo)`
  }
  return null
}

export interface SourceAccount {
  id: number
  password: string
  passwordSetAt: string | null
  passwordAuthorRole: string | null
  deleted: string
  emails: string[]
}

export interface CredentialRow {
  tb_user_id: number
  login_email: string
  password_hash: string
  password_set_at: string | null
  password_author_role: string | null
  deleted: 'S' | 'N'
}

/**
 * O censo de cada conta: devolve as linhas da credencial ou os problemas (por id — nunca o e-mail nem o hash). `liveDuplicates` são os
 * grupos de contas vivas com o mesmo e-mail NA COLAÇÃO DO DESTINO (calculados no banco); a comparação local por caixa é só a cinta.
 */
export function planCredentials(accounts: SourceAccount[], liveDuplicates: number[][] = []): { rows: CredentialRow[]; problems: string[] } {
  const problems: string[] = []
  const rows: CredentialRow[] = []
  const liveByEmail = new Map<string, number[]>()
  for (const a of accounts) {
    if (a.deleted !== 'N' && a.deleted !== 'S') {
      problems.push(`conta ${a.id}: deleted fora de S/N`)
      continue
    }
    if (a.emails.length !== 1) {
      problems.push(`conta ${a.id}: ${a.emails.length} e-mails de login (a credencial exige exatamente 1)`)
      continue
    }
    if (!HASH_SHAPE.test(a.password)) {
      problems.push(`conta ${a.id}: senha fora do formato da casa (nem scrypt nem MD5 legado)`)
      continue
    }
    if (!a.emails[0].trim()) {
      problems.push(`conta ${a.id}: e-mail de login em branco`)
      continue
    }
    if (a.passwordAuthorRole !== null && a.passwordSetAt === null) {
      problems.push(`conta ${a.id}: papel de quem definiu a senha sem o instante (D-UC19 × D-EA7)`)
      continue
    }
    const deleted = a.deleted as 'S' | 'N'
    const email = a.emails[0]
    if (deleted === 'N') {
      const key = email.toLowerCase()
      liveByEmail.set(key, [...(liveByEmail.get(key) ?? []), a.id])
    }
    rows.push({
      tb_user_id: a.id, login_email: email, password_hash: a.password,
      password_set_at: a.passwordSetAt, password_author_role: a.passwordAuthorRole, deleted,
    })
  }
  const groups = new Map<string, number[]>()
  for (const ids of [...liveByEmail.values(), ...liveDuplicates]) {
    if (ids.length > 1) { const s = [...ids].sort((x, y) => x - y); groups.set(s.join(','), s) }
  }
  for (const ids of groups.values()) problems.push(`contas vivas ${ids.join(', ')}: o mesmo e-mail de login (o login escolheria uma calado)`)
  return { rows, problems }
}

const MUTABLE_CREDENTIAL: readonly (keyof CredentialRow)[] = ['password_hash', 'password_set_at', 'password_author_role', 'deleted']

/** As colunas de DADO da filha — sem a PK e sem o `updated_at` (que no destino é a cerca, não cópia). */
export function childDataColumns(table: ChildTable): string[] {
  return CHILD_COLUMNS[table].filter(c => c !== 'tb_user_id' && c !== 'seq' && c !== 'updated_at')
}

/**
 * Re-sincronia de UMA filha já copiada: devolve 'unchanged', 'update' (a origem andou para frente — permitido) ou a razão da recusa
 * (o destino está à frente ou divergiu de um fato imutável — a auth-api já escreveu).
 */
export function childResync(table: ChildTable, dst: Record<string, any>, src: Record<string, any>): 'unchanged' | 'update' | { refuse: string } {
  // re-gate socrático (N1): a cópia leva `updated_at` NULL ("ainda é cópia" — o setes-api o grava em toda escrita da origem e ele não
  // entra no HMAC); destino com `updated_at` = o gatilho carimbou uma escrita fora do ato = a auth-api escreveu
  if (dst.updated_at !== null && dst.updated_at !== undefined) return { refuse: 'updated_at do destino carimbado (escrita fora do ato)' }
  const cols = childDataColumns(table)
  const diff = cols.filter(c => (dst[c] ?? null) !== (src[c] ?? null))
  if (!diff.length) return 'unchanged'
  if (dst.deleted === 'S' && src.deleted !== 'S') return { refuse: 'deleted do destino S e da origem N (anulado não volta a valer)' }
  if (table !== 'tb_user_password_reset') return { refuse: `${diff.join(', ')} divergem num fato imutável` }
  const immutable = diff.filter(c => c === 'code_hmac' || c === 'created_at')
  if (immutable.length) return { refuse: `${immutable.join(', ')} divergem (imutáveis)` }
  if (Number(dst.failed_attempts) > Number(src.failed_attempts)) return { refuse: 'failed_attempts do destino à frente da origem' }
  if (dst.used_at !== null && dst.used_at !== src.used_at) return { refuse: 'used_at do destino gravado e diferente da origem (write-once)' }
  return 'update'
}

export interface MigrationReport {
  credentials: { inserted: number; updated: number; unchanged: number; live: number; deleted: number }
  children: Record<ChildTable, { inserted: number; updated: number; unchanged: number }>
  childrenLeftAtSource: number
  committed: boolean
}

function q(db: string): string {
  if (!/^[a-z0-9_]+$/.test(db)) throw new Error(`nome de banco inválido: ${db}`)
  return `\`${db}\``
}

/** Escrita do ato: o erro do motor sai só com o alvo e o código (nunca a mensagem, que pode trazer o e-mail). */
async function write(conn: Connection, sql: string, params: unknown[], target: string): Promise<void> {
  try {
    await conn.query(sql, params)
  } catch (err: any) {
    // o mysql2 traduz o 4025 do MariaDB pelo nome que o número tem no MySQL 8 (gate adversarial do P2) — o nome sai daqui
    const what = err?.errno === 4025 || err?.errno === 3819 ? 'CHECK violado'
      : err?.errno === 1062 ? 'chave única repetida'
      : err?.errno === 1452 ? 'chave estrangeira sem pai'
      : err?.sqlState === '45000' ? 'recusa de gatilho'
      : String(err?.code ?? 'erro')
    throw new Error(`Escrita recusada pelo banco em ${target}: ${what} (${err?.errno ?? '?'}); nada gravado`)
  }
}

/**
 * Executa o ato numa transação na conexão dada (administrativa, sessão estrita, `dateStrings: true`). `commit=false` = ENSAIO: faz tudo
 * e DESFAZ. Qualquer problema do censo ou divergência = exceção, e nada fica gravado.
 */
export async function migrateCredentials(
  conn: Connection, opts: { sourceDb: string; targetDb: string; commit: boolean },
): Promise<MigrationReport> {
  const pair = sourceTargetProblem(opts.sourceDb, opts.targetDb)
  if (pair) throw new Error(`${pair} — nada lido`)
  const src = q(opts.sourceDb), dst = q(opts.targetDb)
  // D-AU50 (2): só a conta de migração roda o ato — a única da auth-api com o SELECT da senha antiga e a única que os gatilhos da 004
  // dispensam do carimbo com a variável ligada (a administrativa seria carimbada e a re-sincronia acabaria na 1ª rodada)
  const [[who]] = await conn.query<any[]>('SELECT CURRENT_USER() AS me')
  if (String(who?.me ?? '').split('@')[0] !== MIGRATION_ACCOUNT) {
    throw new Error(`O ato da credencial roda só com a conta ${MIGRATION_ACCOUNT} (D-AU50); esta conexão é ${String(who?.me ?? '?')} — nada lido`)
  }
  // PADROES §11 regra 15: o ato DEPENDE da guarda do registro (só ele grava, nada muda, nada se apaga) — confere os três gatilhos da 005
  // pelo corpo e os quatro CHECKs pelo nome antes de ler; faltando um, nada lido (a conta de migração tem TRIGGER: lista vazia = recusa)
  const guard = await tableGuardProblems(conn, opts.targetDb, CHILD_COPY_TABLE, migrationTriggerSpecs(CHILD_COPY_TABLE, CHILD_COPY_MIGRATION_FILE),
    CHILD_COPY_CHECKS)
  if (guard.length) {
    throw new Error(`O registro da cópia (${CHILD_COPY_TABLE}, migration 005) está incompleto — ${guard.join('; ')} — nada lido`)
  }
  // a sessão do ato: os gatilhos do auth_api não carimbam a cópia e deixam a re-sincronia corrigir — só AQUI (cerca de código)
  await conn.query('SET @auth_credential_resync = 1')
  try {
    return await runAct(conn, src, dst, opts.commit)
  } finally {
    await conn.query('SET @auth_credential_resync = NULL').catch(() => undefined)
  }
}

async function runAct(conn: Connection, src: string, dst: string, commit: boolean): Promise<MigrationReport> {
  const reads = credentialActReads(src)
  await conn.beginTransaction()
  try {
    // 1. trava as contas com senha da origem — 1º comando da transação
    const [users] = await conn.query<any[]>(reads.users)
    const ids = users.map(u => Number(u.id))
    const emailsById = new Map<number, string[]>()
    let liveDuplicates: number[][] = []
    if (ids.length) {
      const [mails] = await conn.query<any[]>(reads.mails, [ids])
      for (const r of mails) emailsById.set(Number(r.id), [...(emailsById.get(Number(r.id)) ?? []), String(r.email)])
      const [dups] = await conn.query<any[]>(reads.duplicates)
      liveDuplicates = dups.map(d => String(d.ids).split(',').map(Number))
    }
    const accounts: SourceAccount[] = users.map(u => ({
      id: Number(u.id), password: String(u.password), passwordSetAt: u.password_set_at ?? null,
      passwordAuthorRole: u.password_author_role ?? null, deleted: String(u.deleted), emails: emailsById.get(Number(u.id)) ?? [],
    }))
    // o FATO da janela, lido travando (§9 regra 2): gravado, a credencial é da auth-api (§11.10) e o ato não re-sincroniza mais (gate A9)
    const [[cut]] = await conn.query<any[]>(`SELECT cutover_at FROM ${dst}.\`tb_access_write_cutover\` WHERE id = 1 FOR UPDATE`)
    if (cut?.cutover_at != null) throw new Error(`O fato da janela já foi gravado no ${dst}: a credencial é da auth-api (§11.10); nada gravado`)
    const { rows, problems } = planCredentials(accounts, liveDuplicates)
    if (problems.length) throw new Error(`Censo da credencial recusou o ato (nada gravado):\n  - ${problems.join('\n  - ')}`)

    // 2. o destino, travado por linha
    const [existing] = await conn.query<any[]>(`SELECT * FROM ${dst}.\`tb_user_credential\` ORDER BY tb_user_id FOR UPDATE`)
    const byId = new Map(existing.map(e => [Number(e.tb_user_id), e]))
    const migrating = new Set(rows.map(r => r.tb_user_id))
    const orphans = existing.filter(e => !migrating.has(Number(e.tb_user_id))).map(e => Number(e.tb_user_id))
    if (orphans.length) throw new Error(`O auth_api tem credencial sem par na origem (contas ${orphans.join(', ')}) — dual-write ou origem mudou; nada gravado`)
    const written = existing.filter(e => e.updated_at !== null).map(e => Number(e.tb_user_id))
    if (written.length) {
      throw new Error(`A auth-api já escreveu credenciais (contas ${written.join(', ')}: updated_at preenchido) — a re-sincronia acabou (§11.10); nada gravado`)
    }
    // o REGISTRO do que os atos anteriores copiaram (T8, D-AU24): lido inteiro e travado — ele decide a recusa da filha que sumiu
    const [copiedRows] = await conn.query<any[]>(`SELECT tb_user_id, kind, seq FROM ${dst}.\`${CHILD_COPY_TABLE}\` ORDER BY tb_user_id, kind, seq FOR UPDATE`)
    const copiedBefore = new Set(copiedRows.map(r => `${r.kind}:${Number(r.tb_user_id)}:${Number(r.seq)}`))

    const report: MigrationReport = {
      credentials: { inserted: 0, updated: 0, unchanged: 0, live: 0, deleted: 0 },
      children: Object.fromEntries(CHILD_TABLES.map(t => [t, { inserted: 0, updated: 0, unchanged: 0 }])) as MigrationReport['children'],
      childrenLeftAtSource: 0,
      committed: false,
    }
    for (const r of rows) {
      r.deleted === 'N' ? report.credentials.live++ : report.credentials.deleted++
      const cur = byId.get(r.tb_user_id)
      const target = `tb_user_credential (conta ${r.tb_user_id})`
      if (!cur) {
        await write(conn,
          `INSERT INTO ${dst}.\`tb_user_credential\`
             (tb_user_id, login_email, password_hash, password_set_at, password_author_role, created_at, updated_at, deleted)
           VALUES (?, ?, ?, ?, ?, UTC_TIMESTAMP(), NULL, ?)`,
          [r.tb_user_id, r.login_email, r.password_hash, r.password_set_at, r.password_author_role, r.deleted], target)
        report.credentials.inserted++
        continue
      }
      if (Buffer.compare(Buffer.from(String(cur.login_email)), Buffer.from(r.login_email)) !== 0) {
        throw new Error(`Conta ${r.tb_user_id}: o e-mail de login mudou na origem depois da cópia — é imutável (D-UC1); nada gravado`)
      }
      const changed = MUTABLE_CREDENTIAL.filter(k => (cur[k] ?? null) !== (r[k] ?? null))
      if (!changed.length) { report.credentials.unchanged++; continue }
      await write(conn,
        `UPDATE ${dst}.\`tb_user_credential\`
            SET password_hash = ?, password_set_at = ?, password_author_role = ?, deleted = ?
          WHERE tb_user_id = ?`,
        [r.password_hash, r.password_set_at, r.password_author_role, r.deleted, r.tb_user_id], target)
      report.credentials.updated++
    }

    // 3. filhas — só das contas que migram; a re-sincronia só anda para frente (childResync)
    const expectedChildren: Record<string, number> = {}
    for (const t of CHILD_TABLES) {
      const cols = CHILD_COLUMNS[t]
      const [srcRows] = await conn.query<any[]>(reads.children[t])
      const [dstRows] = await conn.query<any[]>(`SELECT ${cols.map(c => `\`${c}\``).join(', ')} FROM ${dst}.\`${t}\` ORDER BY tb_user_id, seq FOR UPDATE`)
      const key = (r: any) => `${r.tb_user_id}:${r.seq}`
      const srcMap = new Map(srcRows.filter(r => migrating.has(Number(r.tb_user_id))).map(r => [key(r), r]))
      expectedChildren[t] = srcMap.size
      report.childrenLeftAtSource += srcRows.length - srcMap.size
      const extra = dstRows.filter(r => !srcMap.has(key(r))).map(key)
      if (extra.length) throw new Error(`O auth_api tem ${t} sem par na origem (${extra.slice(0, 5).join(', ')}) — a auth-api já escreve ou dual-write; nada gravado`)
      const dstMap = new Map(dstRows.map(r => [key(r), r]))
      const data = childDataColumns(t)
      const copied = ['tb_user_id', 'seq', ...data]
      for (const [k, r] of srcMap) {
        const cur = dstMap.get(k)
        if (!cur) {
          // re-gate adversarial (TRUNCATE) e achado M1 (T8): a filha que um ato anterior copiou — está no REGISTRO — e não está no
          // destino sumiu de lá, mesmo a copiada numa re-sincronia posterior (o `created_at` contra o da credencial deixava essa passar)
          if (copiedBefore.has(`${CHILD_COPY_KIND[t]}:${Number(r.tb_user_id)}:${Number(r.seq)}`)) {
            throw new Error(`${t} (${k}): existia na cópia anterior e sumiu do auth_api — apagada fora do ato; nada gravado`)
          }
          // a cópia leva `updated_at` NULL — "ainda é cópia" (re-gate socrático N1); o registro da 1ª cópia vem logo depois
          await write(conn, `INSERT INTO ${dst}.\`${t}\` (${copied.map(c => `\`${c}\``).join(', ')}) VALUES (${copied.map(() => '?').join(', ')})`,
            copied.map(c => r[c]), `${t} (${k})`)
          await write(conn, `INSERT INTO ${dst}.\`${CHILD_COPY_TABLE}\` (tb_user_id, kind, seq, created_at) VALUES (?, ?, ?, UTC_TIMESTAMP())`,
            [r.tb_user_id, CHILD_COPY_KIND[t], r.seq], `${CHILD_COPY_TABLE} (${CHILD_COPY_KIND[t]}:${k})`)
          report.children[t].inserted++
          continue
        }
        const verdict = childResync(t, cur, r)
        if (verdict === 'unchanged') { report.children[t].unchanged++; continue }
        if (verdict !== 'update') throw new Error(`${t} (${k}): ${verdict.refuse} — a auth-api já escreveu; a re-sincronia acabou (§11.10); nada gravado`)
        await write(conn, `UPDATE ${dst}.\`${t}\` SET ${data.map(c => `\`${c}\` = ?`).join(', ')} WHERE tb_user_id = ? AND seq = ?`,
          [...data.map(c => r[c]), r.tb_user_id, r.seq], `${t} (${k})`)
        report.children[t].updated++
      }
    }

    // 4. pós-condição na mesma transação: o destino tem exatamente o que migra — credenciais e cada filha
    const [[count]] = await conn.query<any[]>(`SELECT COUNT(*) AS n FROM ${dst}.\`tb_user_credential\``)
    if (Number(count.n) !== rows.length) throw new Error(`Pós-condição: o destino tem ${count.n} credenciais e a origem ${rows.length}; nada gravado`)
    for (const t of CHILD_TABLES) {
      const [[c]] = await conn.query<any[]>(`SELECT COUNT(*) AS n FROM ${dst}.\`${t}\``)
      if (Number(c.n) !== expectedChildren[t]) throw new Error(`Pós-condição: ${t} tem ${c.n} linhas no destino e ${expectedChildren[t]} a migrar; nada gravado`)
      // o REGISTRO igual ao destino, chave a chave (T8): pega o TRUNCATE do próprio registro e a cópia anterior à 005 sem registro
      const [diff] = await conn.query<any[]>(
        `SELECT d.tb_user_id, d.seq FROM ${dst}.\`${t}\` d
           LEFT JOIN ${dst}.\`${CHILD_COPY_TABLE}\` x ON x.tb_user_id = d.tb_user_id AND x.kind = ? AND x.seq = d.seq
          WHERE x.tb_user_id IS NULL
         UNION ALL
         SELECT x.tb_user_id, x.seq FROM ${dst}.\`${CHILD_COPY_TABLE}\` x
           LEFT JOIN ${dst}.\`${t}\` d ON d.tb_user_id = x.tb_user_id AND d.seq = x.seq
          WHERE x.kind = ? AND d.tb_user_id IS NULL
         LIMIT 5`, [CHILD_COPY_KIND[t], CHILD_COPY_KIND[t]])
      if (diff.length) {
        throw new Error(`Pós-condição: o registro da cópia (${CHILD_COPY_TABLE}) e ${t} divergem (${diff.map(d => `${d.tb_user_id}:${d.seq}`).join(', ')}); nada gravado`)
      }
    }

    if (commit) { await conn.commit(); report.committed = true }
    else await conn.rollback()
    return report
  } catch (err) {
    await conn.rollback().catch(() => undefined)
    throw err
  }
}
