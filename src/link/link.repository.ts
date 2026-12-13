// O ESCRITOR do vínculo e do convite no central (`tb_institution_has_user`) — auth-api:AUTH.E2.P4, mudança 9 (D-AU4: a auth-api é a dona
// do vínculo; escrita por coluna, CENTRAL_WRITES). Repositório de escritor da cerca `access-write-fence.test.ts`: toda função recebe a
// conexão de `withAccessWrite` e nunca abre a sua.
// Origem: `setes-api src/shared/user/invite.ts:105-157` (`inviteToInstitution`), `src/shared/user/index.ts:128-138` (o vínculo da criação,
// D-UC14), `src/modules/users/users.repository.ts:220-257` (o "ativo" do vínculo), `:490-575` (`setInstitutionLinks`) e `:587-599`
// (`withdrawInvite`) @ `aa94dc0`. CÓPIA GÊMEA DE TRANSIÇÃO — morre no setes-api na janela (`setes-api:AUTH.E7.P2`).
// Diferenças: a transação é a de quem chama (`withAccessWrite`, com o fato da janela); o central pelo nome validado; o `withDeadlockRetry`
// do `setInstitutionLinks` é do serviço (`retryOnDeadlock` em volta da transação inteira).
import type { PoolConnection, ResultSetHeader } from 'mysql2/promise'
import { central } from '../db/central'
import { HttpError, ErrorCodes } from '../http/errors'
import { INVITE_STATE_SQL, InviteOutcome, LinkInviteState, pendingInviteSql } from './invite'

type Conn = Pick<PoolConnection, 'query'>

export interface InstitutionLinkInput { institutionId: number; kind: string }

/**
 * Grava o CONVITE de um ator que JÁ tem credencial, com a linha do par travada:
 *   sem vínculo → INSERT pendente; convite retirado ou vínculo excluído nunca aceito → regrava (D-UC15); pendente → nada muda;
 *   aceito, ativo ou sem convite → 409 USER_ALREADY_LINKED.
 */
export async function inviteToInstitution(
  conn: Conn, userId: number, institutionId: number, kind: string, inviterId: number | null,
): Promise<InviteOutcome> {
  const C = central()
  const [rows] = await conn.query<any[]>(
    `SELECT deleted, ${INVITE_STATE_SQL('')} AS inviteState
       FROM ${C}.tb_institution_has_user
      WHERE tb_institution_id = ? AND tb_user_id = ?
      FOR UPDATE`,
    [institutionId, userId]
  )
  if ((rows as any[]).length === 0) {
    await conn.query(
      `INSERT INTO ${C}.tb_institution_has_user
         (tb_institution_id, tb_user_id, kind, active, created_at, updated_at, deleted, tb_user_inviter_id, invited_at)
       VALUES (?, ?, ?, 'N', NOW(), NOW(), 'N', ?, NOW())`,
      [institutionId, userId, kind, inviterId]
    )
    return 'invited'
  }
  const row = (rows as any[])[0]
  const invite = (row.inviteState ?? null) as LinkInviteState
  if (invite === 'pending' && row.deleted !== 'S') {
    await conn.query(
      `UPDATE ${C}.tb_institution_has_user SET kind = ?, updated_at = NOW()
        WHERE tb_institution_id = ? AND tb_user_id = ? AND kind <> ?`,
      [kind, institutionId, userId, kind]
    )
    return 'already-pending'
  }
  if (invite === 'withdrawn' || (row.deleted === 'S' && invite !== 'accepted')) {
    await conn.query(
      `UPDATE ${C}.tb_institution_has_user
          SET kind = ?, active = 'N', deleted = 'N', tb_user_inviter_id = ?, invited_at = NOW(),
              accepted_at = NULL, invite_withdrawn_at = NULL, updated_at = NOW()
        WHERE tb_institution_id = ? AND tb_user_id = ?`,
      [kind, inviterId, institutionId, userId]
    )
    return 'reinvited'
  }
  const msg = 'Este e-mail já é de um usuário deste estabelecimento — edite-o na lista'
  throw new HttpError(409, msg, [{ field: 'email', message: msg }], ErrorCodes.USER_ALREADY_LINKED)
}

/** D-UC14: o vínculo da CRIAÇÃO da credencial nasce ativo e já aceito — convite e aceite no MESMO instante. INSERT puro (1062 = corrida). */
export async function insertAcceptedLink(
  conn: Conn, userId: number, institutionId: number, kind: string, inviterId: number | null,
): Promise<void> {
  await conn.query(
    `INSERT INTO ${central()}.tb_institution_has_user
       (tb_institution_id, tb_user_id, kind, active, created_at, updated_at, deleted, tb_user_inviter_id, invited_at, accepted_at)
     VALUES (?, ?, ?, 'S', NOW(), NOW(), 'N', ?, NOW(), NOW())`,
    [institutionId, userId, kind, inviterId]
  )
}

/** O "ativo" do VÍNCULO (D-PV19/D-UC2) — vale NA HORA (D-UC9; o veredito lê a view viva). */
export async function setLinkActive(conn: Conn, userId: number, institutionId: number, active: 'S' | 'N'): Promise<void> {
  await conn.query(
    `UPDATE ${central()}.tb_institution_has_user SET active = ?, updated_at = NOW()
      WHERE tb_user_id = ? AND tb_institution_id = ? AND deleted = 'N'`,
    [active, userId, institutionId]
  )
}

/** Retira o convite AINDA NÃO ACEITO do par (D-UC15); senão 409 INVITE_NOT_PENDING. */
export async function withdrawInvite(conn: Conn, userId: number, institutionId: number): Promise<void> {
  const [res] = await conn.query<ResultSetHeader>(
    `UPDATE ${central()}.tb_institution_has_user
        SET invite_withdrawn_at = NOW(), updated_at = NOW()
      WHERE tb_institution_id = ? AND tb_user_id = ? AND deleted = 'N'
        AND ${pendingInviteSql()}`,
    [institutionId, userId]
  )
  if (Number(res?.affectedRows ?? 0) !== 1) {
    throw new HttpError(409, 'Não há convite aguardando aceite deste usuário neste estabelecimento', [], ErrorCodes.INVITE_NOT_PENDING)
  }
}

/**
 * Sincroniza os vínculos (ferramenta do Super para a credencial inteira — D-UC16), com as linhas do ator travadas:
 *   na lista, sem vínculo → convite pendente; pendente → só o perfil; retirado ou excluído nunca aceito → convite renovado;
 *   aceito ou sem convite → perfil e ativo; fora da lista, pendente → RETIRADO; fora da lista, os demais → inativo.
 * Devolve os estabelecimentos com convite NOVO ou renovado (o aviso sai depois do commit).
 */
export async function setInstitutionLinks(
  conn: Conn, userId: number, links: readonly InstitutionLinkInput[], inviterId: number | null,
): Promise<number[]> {
  const C = central()
  const [rows] = await conn.query<any[]>(
    `SELECT tb_institution_id AS institutionId, deleted, ${INVITE_STATE_SQL('')} AS inviteState
       FROM ${C}.tb_institution_has_user
      WHERE tb_user_id = ?
      FOR UPDATE`,
    [userId]
  )
  const current = new Map<number, { deleted: boolean; invite: LinkInviteState }>(
    (rows as any[]).map(r => [Number(r.institutionId), { deleted: r.deleted === 'S', invite: (r.inviteState ?? null) as LinkInviteState }]))
  const invited: number[] = []
  for (const l of links) {
    const row = current.get(l.institutionId)
    if (!row) {
      await conn.query(
        `INSERT INTO ${C}.tb_institution_has_user
           (tb_institution_id, tb_user_id, kind, active, created_at, updated_at, deleted, tb_user_inviter_id, invited_at)
         VALUES (?, ?, ?, 'N', NOW(), NOW(), 'N', ?, NOW())`,
        [l.institutionId, userId, l.kind, inviterId]
      )
      invited.push(l.institutionId)
    } else if (row.invite === 'pending' && !row.deleted) {
      await conn.query(
        `UPDATE ${C}.tb_institution_has_user SET kind = ?, updated_at = NOW() WHERE tb_institution_id = ? AND tb_user_id = ?`,
        [l.kind, l.institutionId, userId]
      )
    } else if (row.invite === 'withdrawn' || (row.deleted && row.invite !== 'accepted')) {
      await conn.query(
        `UPDATE ${C}.tb_institution_has_user
            SET kind = ?, active = 'N', deleted = 'N', tb_user_inviter_id = ?, invited_at = NOW(),
                accepted_at = NULL, invite_withdrawn_at = NULL, updated_at = NOW()
          WHERE tb_institution_id = ? AND tb_user_id = ?`,
        [l.kind, inviterId, l.institutionId, userId]
      )
      invited.push(l.institutionId)
    } else {
      await conn.query(
        `UPDATE ${C}.tb_institution_has_user SET kind = ?, active = 'S', deleted = 'N', updated_at = NOW()
          WHERE tb_institution_id = ? AND tb_user_id = ?`,
        [l.kind, l.institutionId, userId]
      )
    }
  }
  const kept = new Set(links.map(l => l.institutionId))
  for (const [institutionId, row] of current) {
    if (kept.has(institutionId)) continue
    if (row.invite === 'pending' && !row.deleted) {
      await conn.query(
        `UPDATE ${C}.tb_institution_has_user SET invite_withdrawn_at = NOW(), updated_at = NOW() WHERE tb_institution_id = ? AND tb_user_id = ?`,
        [institutionId, userId]
      )
    } else {
      await conn.query(
        `UPDATE ${C}.tb_institution_has_user SET active = 'N', updated_at = NOW() WHERE tb_institution_id = ? AND tb_user_id = ?`,
        [institutionId, userId]
      )
    }
  }
  return invited
}
