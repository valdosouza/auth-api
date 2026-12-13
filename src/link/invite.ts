// O CONVITE no vínculo — a parte de LEITURA (auth-api:AUTH.E2.P4, mudança 9).
// Origem: `setes-api src/shared/user/invite.ts` @ `aa94dc0` (`pendingInviteSql`, `INVITE_STATE_SQL`, `LinkInviteState`, `InviteOutcome`,
// `findInviteNoticeData`, `hasSuperLink`) e `src/modules/users/users.repository.ts:178-203` (`listActiveUserLinks`).
// CÓPIA GÊMEA DE TRANSIÇÃO — morre no setes-api na janela (`setes-api:AUTH.E7.P2`).
// Diferenças: o central pelo nome validado (`central()`); o aviso leva o e-mail de LOGIN da CREDENCIAL (`tb_user_credential.login_email`,
// D-AU5/D-UC12 — não a cadeia de cadastro); a escrita do vínculo é de `link.repository.ts` (dentro de `withAccessWrite`).
// A conferência das colunas e dos CHECKs do script central 75 (`assertInviteSchema`) fica no setes-api até a janela.
import pool, { Queryable } from '../db/connection'
import { central } from '../db/central'

/** SQL do "aguardando aceite" sobre `tb_institution_has_user` — o prefixo é o alias da tabela, com o ponto. */
export function pendingInviteSql(alias = ''): string {
  return `(${alias}invited_at IS NOT NULL AND ${alias}accepted_at IS NULL AND ${alias}invite_withdrawn_at IS NULL)`
}

/** Situação do convite de um vínculo: `null` = sem convite (anterior ao 75, do setes-sync). */
export type LinkInviteState = 'pending' | 'withdrawn' | 'accepted' | null

/** CASE do estado do convite sobre `tb_institution_has_user` — o prefixo é o alias da tabela, com o ponto. */
export const INVITE_STATE_SQL = (a: string) =>
  `CASE WHEN ${a}invited_at IS NULL THEN NULL
        WHEN ${a}accepted_at IS NOT NULL THEN 'accepted'
        WHEN ${a}invite_withdrawn_at IS NOT NULL THEN 'withdrawn'
        ELSE 'pending' END`

/** Resultado do convite: novo vínculo, convite renovado (retirado antes, ou vínculo excluído) ou já pendente (nada muda). */
export type InviteOutcome = 'invited' | 'reinvited' | 'already-pending'

export interface UserLink {
  institutionId: number; kind: string; alive: boolean; deleted: boolean; invite: LinkInviteState; creator: boolean
}

/**
 * TODOS os vínculos do ator, vivos ou adormecidos (o login é GLOBAL). `creator` (A-UC7): o vínculo de CRIAÇÃO grava convite e aceite no
 * MESMO instante (D-UC14); os de antes do 75 não têm convite; o `SYNC` nunca é criador.
 */
export async function listUserLinks(userId: number, q: Queryable = pool): Promise<UserLink[]> {
  const [rows] = await q.query<any[]>(
    `SELECT tb_institution_id AS institutionId, kind, (active = 'S' AND deleted = 'N') AS isAlive, (deleted = 'S') AS isDeleted,
            ${INVITE_STATE_SQL('')} AS inviteState,
            ((invited_at IS NULL AND BINARY kind <> 'SYNC') OR invited_at = accepted_at) AS isCreator
       FROM ${central()}.tb_institution_has_user
      WHERE tb_user_id = ?`,
    [userId]
  )
  return (rows as any[]).map(r => ({
    institutionId: Number(r.institutionId), kind: String(r.kind ?? ''), alive: Boolean(Number(r.isAlive)),
    deleted: Boolean(Number(r.isDeleted ?? 0)), invite: (r.inviteState ?? null) as LinkInviteState, creator: Boolean(Number(r.isCreator ?? 0)),
  }))
}

/** A conta tem vínculo de SUPER (vivo ou adormecido)? (D-UC17, D-UC22) */
export async function hasSuperLink(userId: number, q: Queryable = pool): Promise<boolean> {
  const [rows] = await q.query<any[]>(
    `SELECT 1 FROM ${central()}.tb_institution_has_user WHERE tb_user_id = ? AND BINARY kind = 'super' LIMIT 1`, [userId])
  return (rows as any[]).length > 0
}

/** Dados do aviso de convite (D-UC12): o e-mail de LOGIN da credencial VIVA do titular e o nome do estabelecimento — nada mais. */
export async function findInviteNoticeData(
  userId: number, institutionId: number, q: Queryable = pool,
): Promise<{ email: string; institutionName: string } | null> {
  const [rows] = await q.query<any[]>(
    `SELECT c.login_email AS email, COALESCE(NULLIF(ie.nick_trade, ''), ie.name_company) AS institutionName
       FROM tb_user_credential c
       INNER JOIN ${central()}.tb_entity ie ON ie.id = ?
      WHERE c.tb_user_id = ? AND c.deleted = 'N'
      LIMIT 1`,
    [institutionId, userId]
  )
  const r = (rows as any[])[0]
  return r && r.email && r.institutionName ? { email: String(r.email), institutionName: String(r.institutionName) } : null
}
