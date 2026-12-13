// Origem: `fiscal-api/src/access/access.ts` (`sessionOf`, `liveIdentity`, `iatAsUtcDatetime`) e `setes-api/src/shared/access/index.ts`
// (`liveSession`). CÓPIA GÊMEA DE TRANSIÇÃO — morre no setes-api na janela (AUTH.E2.P7.T4); a peça do núcleo segue sendo a dos verificadores.
import { HttpError, ErrorCodes } from '../http/errors'
import { logger } from '../log'
import { central } from '../db/central'
import { isTenantSchema } from '../db/tenant-schema'
import pool, { Queryable } from '../db/connection'
import type { TokenIdentity } from '../token/product-token'

/** Perfil VIVO do vínculo (`vw_user_link.profile`): 'super' só na institution da Setes; qualquer outro `kind` = 'user'. */
export type AccessProfile = 'super' | 'admin' | 'user'
const PROFILES: readonly string[] = ['super', 'admin', 'user']

/** A sessão viva: a identidade do token + o PERFIL VIVO (D-AU3 — o token não leva `role`). */
export interface LiveSession extends TokenIdentity {
  profile: AccessProfile
  vendor:  boolean
}

/** O `iat` (segundos de época) como o literal DATETIME UTC que `password_set_at` guarda (nunca `UNIX_TIMESTAMP` — depende do fuso da sessão). */
export function iatAsUtcDatetime(iat: number): string {
  if (!Number.isSafeInteger(iat) || iat <= 0) throw new Error(`iat inválido: ${iat}`)
  return new Date(iat * 1000).toISOString().slice(0, 19).replace('T', ' ')
}

/**
 * A SESSÃO viva (D-UC9 + D-AU3): o vínculo do usuário com o estabelecimento DO TOKEN, com o schema do token, está vivo (credencial, vínculo
 * e estabelecimento ativos — `vw_user_link`)? E a senha atual foi definida ATÉ o `iat` (D-EA7: `iat < password_set_at` = sessão derrubada;
 * `iat = T` vale)? `null` = a sessão não vale mais. Falha de LEITURA = 503 SESSION_UNAVAILABLE (o classificador é um só).
 * Gates do P3 (socrático M1, adversarial M1/B2): a `vw_user_link` lê o instante de `setes_central.tb_user`, que a auth-api NÃO escreve
 * (nada de dual-write) — então a sessão confere TAMBÉM a CREDENCIAL no `auth_api` (o mesmo pool): viva (`deleted = 'N'`) e com a senha
 * definida ATÉ o `iat`. A troca de senha feita na auth-api derruba as sessões antigas já agora, e a credencial excluída também; sem
 * credencial = sem sessão (todo token da auth-api nasceu de uma credencial). O P5 (D-AU35) pôs o instante da CREDENCIAL no texto da
 * `vw_user_link` da auth-api (`src/access-views/text.ts`), que entra no ato da janela (AUTH.E2.P7.T10); até lá a view real é a do
 * `sql/70`, e esta conferência fica (depois dela, é redundante e inofensiva).
 */
export async function sessionOf(q: Queryable, who: TokenIdentity, iat: number): Promise<LiveSession | null> {
  // o validador ÚNICO do schema de cliente (auth-api:AUTH.E2.P4, mudança 3; D-AU26)
  if (!isTenantSchema(who.schemaName)) throw new Error(`schema inválido: ${who.schemaName}`)
  const iatLiteral = iatAsUtcDatetime(iat)                              // iat inválido lança AQUI, antes do banco (nunca vira 503)
  let rows: unknown
  try {
    ;[rows] = await q.query(
      `SELECT l.profile, l.vendor FROM ${central()}.vw_user_link l
        INNER JOIN tb_user_credential c ON (c.tb_user_id = l.tb_user_id AND c.deleted = 'N')
        WHERE l.tb_user_id = ? AND l.tb_institution_id = ? AND l.schema_name = ?
          AND (l.password_set_at IS NULL OR l.password_set_at <= ?)
          AND (c.password_set_at IS NULL OR c.password_set_at <= ?) LIMIT 2`,
      [who.userId, who.institutionId, who.schemaName, iatLiteral, iatLiteral])
  } catch (err) {
    try { logger.error('Sessão viva não pôde ser lida', { message: err instanceof Error ? err.message : String(err) }) } catch { /* nunca derruba */ }
    throw new HttpError(503, 'Serviço indisponível — tente novamente', undefined, ErrorCodes.SESSION_UNAVAILABLE)
  }
  if (!Array.isArray(rows) || rows.length !== 1) return null          // PK (institution, user): mais de uma linha = view adulterada
  const profile = String((rows[0] as any).profile)
  if (!PROFILES.includes(profile)) return null                         // falha FECHADA: perfil fora do domínio não autentica
  return {
    institutionId: who.institutionId, userId: who.userId, schemaName: who.schemaName,
    profile: profile as AccessProfile, vendor: (rows[0] as any).vendor === 'S',
  }
}

/** O adaptador do setes-api (`liveSession`): a sessão viva pelo pool da casa — `null` = 401 SESSION_REVOKED em quem chama. */
export async function liveSession(identity: TokenIdentity, iat: number): Promise<LiveSession | null> {
  return sessionOf(pool, identity, iat)
}

/** A mensagem do 401 SESSION_REVOKED (a mesma do setes-api/núcleo). */
export const SESSION_REVOKED_MESSAGE = 'O acesso deste usuário a este estabelecimento não vale mais — entre de novo'
