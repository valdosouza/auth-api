// As LEITURAS do cadastro de Usuário na auth-api (auth-api:AUTH.E2.P4, mudança 9).
// Origem: `setes-api src/modules/users/users.repository.ts:45-218, 259-310` (critérios, `listUsers`, `listInstitutionLookup`,
// `userLinkedToInstitution`, `getUser`, `userExists`, `listInstitutionLinks`, `findInstitutionSchema`) e `src/shared/user/index.ts`
// (`findLoginEmailOwner`) @ `aa94dc0`. CÓPIA GÊMEA DE TRANSIÇÃO — morre no setes-api na janela (`setes-api:AUTH.E7.P2`).
// Diferenças (D-AU5/D-AU14):
//   - o e-mail de LOGIN é o da CREDENCIAL (`auth_api.tb_user_credential.login_email`) — a lista e o detalhe não leem a cadeia de cadastro;
//     o dono do e-mail é a credencial VIVA (`login_email_live`); "tem credencial" é a linha existir (nunca `tb_user.password`);
//   - a cadeia de cadastro (`tb_entity_has_mailing` + `tb_mailing`, grupo LOGIN) é lida SÓ pela amarra da D-AU33 (`loginMailingEmail`);
//   - o central pelo nome validado; o `q` injetável (a transação de quem chama).
import pool, { Queryable } from '../db/connection'
import { central } from '../db/central'
import { ListQuery, PagedRows, SearchCriterion, escapeLike } from '../list'
import { normalizeLoginEmail } from '../credential/login-email'
import { INVITE_STATE_SQL, LinkInviteState, pendingInviteSql } from '../link/invite'

export const USER_KINDS = ['user', 'admin', 'super'] as const
export type UserKind = typeof USER_KINDS[number]

/** O grupo LOGIN da cadeia de e-mails do cadastro (`tb_mailing_group` 2 — 'sistema'). */
export const LOGIN_GROUP_ID = 2

export const USER_INSTITUTION_IDS = () =>
  `(SELECT uih.tb_institution_id FROM ${central()}.tb_institution_has_user uih
     WHERE uih.tb_user_id = u.id AND uih.active = 'S' AND uih.deleted = 'N')`

/** A-UC4: o vínculo EM FOCO nascido de convite e nunca aceito não mostra o NOME da pessoa (nem a busca por nome o acha). */
const NEVER_ACCEPTED_IN_FOCUS = '(ihu.invited_at IS NOT NULL AND ihu.accepted_at IS NULL)'
const NAME_IN_FOCUS = (col: string) => `CASE WHEN ${NEVER_ACCEPTED_IN_FOCUS} THEN NULL ELSE ${col} END`

export function userSearchCriteria(): readonly SearchCriterion[] {
  return [
    { key: 'name', kind: 'text', labelKey: 'search.users.name', expr: [NAME_IN_FOCUS('e.nick_trade'), NAME_IN_FOCUS('e.name_company')] },
    { key: 'email', kind: 'text', labelKey: 'search.users.email', expr: 'cr.login_email' },
    { key: 'kind', kind: 'options', labelKey: 'search.users.kind', expr: 'ihu.kind', options: USER_KINDS },
    { key: 'institution', kind: 'lookup', labelKey: 'search.users.institution', shape: 'set',
      expr: USER_INSTITUTION_IDS(), lookup: '/v1/users/institution-lookup' },
    { key: 'active', kind: 'bool', labelKey: 'search.users.active', expr: 'COALESCE(ihu.active, u.active)', boolValues: ['S', 'N'] },
    { key: 'createdAt', kind: 'date', labelKey: 'search.users.createdAt', expr: NAME_IN_FOCUS('u.created_at'), storage: 'datetime' },
  ]
}

export interface UserListRow { id: number; name: string | null; email: string | null; active: string; kind: string | null; invite: LinkInviteState }
export interface UserRow {
  id: number; nameCompany: string | null; nickTrade: string | null; email: string | null; invite: LinkInviteState
  hasCredential: boolean | null; active: 'S' | 'N' | null
}
export interface InstitutionLookupRow { id: number; name: string }
export interface UserInstitutionGrant { institutionId: number; name: string; schemaName: string; kind: string | null; granted: 'S' | 'N'; invite: 'pending' | null }

/** Lista PAGINADA; [institutionId] null = todos (super); informado = só os vinculados (o vínculo EM FOCO, LEFT JOIN 1:1). */
export async function listUsers(query: ListQuery, institutionId: number | null, q: Queryable = pool): Promise<PagedRows<UserListRow>> {
  const like = `%${escapeLike(query.filter)}%`
  const where =
    `FROM ${central()}.tb_user u
       INNER JOIN ${central()}.tb_entity e ON e.id = u.id
       LEFT JOIN tb_user_credential cr ON cr.tb_user_id = u.id AND cr.deleted = 'N'
       LEFT JOIN ${central()}.tb_institution_has_user ihu
         ON ihu.tb_user_id = u.id AND ihu.tb_institution_id = ? AND ihu.deleted = 'N'
     WHERE u.deleted = 'N'
       AND (? = '' OR ${NAME_IN_FOCUS('e.nick_trade')} LIKE ? OR ${NAME_IN_FOCUS('e.name_company')} LIKE ? OR cr.login_email LIKE ?)
       AND (? IS NULL OR ihu.tb_user_id IS NOT NULL)${query.criteria.sql}`
  const params = [institutionId, query.filter, like, like, like, institutionId, ...query.criteria.params]
  const [rows] = await q.query<any[]>(
    `SELECT u.id,
            ${NAME_IN_FOCUS('COALESCE(e.nick_trade, e.name_company)')} AS name,
            cr.login_email AS email,
            COALESCE(ihu.active, u.active) AS active,
            ihu.kind,
            CASE WHEN ihu.tb_user_id IS NULL THEN NULL ELSE ${INVITE_STATE_SQL('ihu.')} END AS invite
     ${where}
     ORDER BY name, u.id
     LIMIT ? OFFSET ?`,
    [...params, query.pageSize, query.offset]
  )
  const [count] = await q.query<any[]>(`SELECT COUNT(*) AS total ${where}`, params)
  return { rows: rows as UserListRow[], total: Number((count as any[])[0].total) }
}

/** Instituições para o critério "instituição" (D-BA24 — só Super). */
export async function listInstitutionLookup(filter: string, q: Queryable = pool): Promise<InstitutionLookupRow[]> {
  const like = filter ? `%${escapeLike(filter)}%` : null
  const [rows] = await q.query<any[]>(
    `SELECT i.id, COALESCE(NULLIF(e.nick_trade, ''), e.name_company) AS name
       FROM ${central()}.tb_institution i
       INNER JOIN ${central()}.tb_entity e ON e.id = i.id
      WHERE i.deleted = 'N'
        AND (? IS NULL OR e.nick_trade LIKE ? OR e.name_company LIKE ?)
      ORDER BY name, i.id
      LIMIT 50`,
    [like, like, like]
  )
  return rows as InstitutionLookupRow[]
}

/** Vínculo ATIVO com a institution, ou CONVITE PENDENTE (CONV.E2.P6 — os privilégios do convite ficam inertes até o aceite). */
export async function userLinkedToInstitution(userId: number, institutionId: number, q: Queryable = pool): Promise<boolean> {
  const [rows] = await q.query<any[]>(
    `SELECT 1 FROM ${central()}.tb_institution_has_user
      WHERE tb_user_id = ? AND tb_institution_id = ? AND deleted = 'N' AND (active = 'S' OR ${pendingInviteSql()})`,
    [userId, institutionId]
  )
  return (rows as any[]).length > 0
}

/** Usuário completo; `active` é o do VÍNCULO com `institutionId` (null = sem foco → null). A-UC4: o nunca aceito não diz se há credencial. */
export async function getUser(id: number, institutionId: number | null = null, q: Queryable = pool): Promise<UserRow | null> {
  const [rows] = await q.query<any[]>(
    `SELECT u.id,
            ${NAME_IN_FOCUS('e.name_company')} AS nameCompany,
            ${NAME_IN_FOCUS('e.nick_trade')}   AS nickTrade,
            cr.login_email AS email,
            CASE WHEN ihu.tb_user_id IS NULL THEN NULL ELSE ${INVITE_STATE_SQL('ihu.')} END AS invite,
            CASE WHEN ${NEVER_ACCEPTED_IN_FOCUS} THEN NULL ELSE (cr.tb_user_id IS NOT NULL) END AS hasCredential,
            CASE WHEN ? IS NULL THEN NULL
                 WHEN ihu.tb_user_id IS NULL THEN 'N'
                 WHEN ihu.active = 'S' AND ihu.deleted = 'N' THEN 'S' ELSE 'N' END AS active
     FROM ${central()}.tb_user u
       INNER JOIN ${central()}.tb_entity e ON e.id = u.id
       LEFT JOIN tb_user_credential cr ON cr.tb_user_id = u.id
       LEFT JOIN ${central()}.tb_institution_has_user ihu ON ihu.tb_user_id = u.id AND ihu.tb_institution_id = ?
     WHERE u.id = ? AND u.deleted = 'N'`,
    [institutionId, institutionId, id]
  )
  const row = (rows as any[])[0]
  return row ? ({ ...row, hasCredential: row.hasCredential === null ? null : Boolean(Number(row.hasCredential)) } as UserRow) : null
}

/** O ATOR vivo (central, não excluído). */
export async function userExists(id: number, q: Queryable = pool): Promise<boolean> {
  const [rows] = await q.query<any[]>(`SELECT 1 FROM ${central()}.tb_user WHERE id = ? AND deleted = 'N'`, [id])
  return (rows as any[]).length > 0
}

/** O dono do e-mail de LOGIN: a credencial VIVA com esse e-mail (D-AU5). */
export async function findLoginEmailOwner(email: string, q: Queryable = pool): Promise<number | null> {
  const [rows] = await q.query<any[]>(
    'SELECT tb_user_id AS id FROM tb_user_credential WHERE login_email_live = ? LIMIT 1', [normalizeLoginEmail(email)])
  return (rows as any[])[0] ? Number((rows as any[])[0].id) : null
}

/** A credencial do ator existe (viva ou não)? A PK é o ator: uma linha só. `lock` (dentro da transação do `admitActor`): lê travando —
 *  a corrida com outra escrita é serializada, não lida velha (gate socrático 2026-12-13, PADROES §11 regra 12). */
export async function hasCredentialRow(userId: number, q: Queryable = pool, lock = false): Promise<boolean> {
  const [rows] = await q.query<any[]>(`SELECT 1 FROM tb_user_credential WHERE tb_user_id = ?${lock ? ' LOCK IN SHARE MODE' : ''}`, [userId])
  return (rows as any[]).length > 0
}

/** D-AU33: o e-mail do grupo LOGIN da CADEIA DE CADASTRO do ator (o que o setes-api gravou ao criá-lo) — null = sem e-mail de login. */
export async function loginMailingEmail(userId: number, q: Queryable = pool): Promise<string | null> {
  const [rows] = await q.query<any[]>(
    `SELECT m.email
       FROM ${central()}.tb_entity_has_mailing ehm
       INNER JOIN ${central()}.tb_mailing m ON m.id = ehm.tb_mailing_id AND m.deleted = 'N'
      WHERE ehm.tb_entity_id = ? AND ehm.tb_mailing_group_id = ${LOGIN_GROUP_ID} AND ehm.deleted = 'N'`,
    [userId]
  )
  return (rows as any[]).length === 1 ? String((rows as any[])[0].email) : null
}

/** Quantos vínculos o ator tem — de QUALQUER estado e `kind` (D-AU33: ator virgem = nenhum). `lock`: lê travando (o vínculo do sync ou
 *  do Super gravado em paralelo espera o COMMIT — gate socrático 2026-12-13). */
export async function countAllLinks(userId: number, q: Queryable = pool, lock = false): Promise<number> {
  const [rows] = await q.query<any[]>(
    `SELECT COUNT(*) AS linkCount FROM ${central()}.tb_institution_has_user WHERE tb_user_id = ?${lock ? ' LOCK IN SHARE MODE' : ''}`, [userId])
  return Number((rows as any[])[0].linkCount)
}

/** Todas as institutions vivas + a situação do vínculo do usuário. */
export async function listInstitutionLinks(userId: number, q: Queryable = pool): Promise<UserInstitutionGrant[]> {
  const [rows] = await q.query<any[]>(
    `SELECT i.id AS institutionId, e.nick_trade AS name, i.schema_name AS schemaName, ihu.kind,
            CASE WHEN ihu.tb_user_id IS NOT NULL THEN 'S' ELSE 'N' END AS granted,
            CASE WHEN ihu.tb_user_id IS NOT NULL AND ${pendingInviteSql('ihu.')} THEN 'pending' END AS invite
     FROM ${central()}.tb_institution i
       INNER JOIN ${central()}.tb_entity e ON e.id = i.id
       LEFT JOIN ${central()}.tb_institution_has_user ihu
         ON ihu.tb_institution_id = i.id AND ihu.tb_user_id = ? AND ihu.deleted = 'N'
        AND (ihu.active = 'S' OR ${pendingInviteSql('ihu.')})
     WHERE i.deleted = 'N'
     ORDER BY name`,
    [userId]
  )
  return rows as UserInstitutionGrant[]
}

/** Schema do institution alvo (não excluído). */
export async function findInstitutionSchema(institutionId: number, q: Queryable = pool): Promise<string | null> {
  const [rows] = await q.query<any[]>(`SELECT schema_name AS schemaName FROM ${central()}.tb_institution WHERE id = ? AND deleted = 'N'`, [institutionId])
  return (rows as any[]).length > 0 ? String((rows as any[])[0].schemaName) : null
}
