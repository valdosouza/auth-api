// Origem: `setes-api src/gateway/super.guard.ts`, `src/gateway/admin.guard.ts`, `src/shared/auth/roles.ts` (`isOwnVendorInstitution`,
// `isSuper`, `isAdmin`) e a porta delegada da `institution-interfaces` (`src/gateway/router.ts:92`, `gatedModule(…, { delegatedSuper })`)
// @ `aa94dc0`. CÓPIA GÊMEA DE TRANSIÇÃO — morre no setes-api na janela (`setes-api:AUTH.E7.P2`).
// Diferenças da cópia (auth-api:AUTH.E2.P4, mudança 5): o perfil é o VIVO da sessão (`src/access/session.ts`, D-AU3 — o token não leva
// `role`); o veredito da porta delegada lê a `vw_user_access` do schema da sessão pelo NOME do verbo (D-PV53), sem a biblioteca do núcleo.
import { Request, Response, NextFunction, RequestHandler } from 'express'
import pool, { Queryable } from '../db/connection'
import { tenantSchemaSql } from '../db/tenant-schema'
import type { LiveSession } from '../access/session'
import type { PrivilegeName } from '../registry/registry-guard'
import { ErrorCodes } from './errors'
import { logger } from '../log'

/** A instituição da Setes (D-PV37: o literal fica até a onda 1 do grupo). */
export const SETES_INSTITUTION_ID = 1

export function isOwnVendorInstitution(institutionId: number | null | undefined): boolean {
  return institutionId === SETES_INSTITUTION_ID
}

/** 'super' só vale no vínculo com a instituição da Setes. */
export function isSuper(s?: Pick<LiveSession, 'institutionId' | 'profile'>): boolean {
  return isOwnVendorInstitution(s?.institutionId) && s?.profile === 'super'
}

/** Admin da PRÓPRIA instituição; o super também passa. */
export function isAdmin(s?: Pick<LiveSession, 'institutionId' | 'profile'>): boolean {
  return isSuper(s) || s?.profile === 'admin'
}

export function superGuard(req: Request, res: Response, next: NextFunction): void {
  if (!isSuper(req.institution)) {
    res.status(403).json({ error: 'Acesso restrito à equipe Setes', code: ErrorCodes.FORBIDDEN })
    return
  }
  next()
}

export function adminGuard(req: Request, res: Response, next: NextFunction): void {
  if (!isAdmin(req.institution)) {
    res.status(403).json({ error: 'Acesso restrito a administradores', code: ErrorCodes.FORBIDDEN })
    return
  }
  next()
}

/** O verbo [privilege] na interface [interfaceKey] está na `vw_user_access` do schema da sessão? (nome EXATO — binário na view). */
export async function hasPrivilege(
  s: Pick<LiveSession, 'userId' | 'institutionId' | 'schemaName'>, interfaceKey: string, privilege: PrivilegeName, q: Queryable = pool,
): Promise<boolean> {
  const [rows] = await q.query<any[]>(
    `SELECT 1 FROM ${tenantSchemaSql(s.schemaName)}.vw_user_access
      WHERE tb_user_id = ? AND tb_institution_id = ? AND interface_key = ? AND privilege = ? LIMIT 1`,
    [s.userId, s.institutionId, interfaceKey, privilege])
  return (rows as any[]).length > 0
}

/** O verbo da porta pelo método HTTP (o mesmo mapa da guarda por roteador do setes-api). */
const PRIVILEGE_BY_METHOD: Readonly<Record<string, PrivilegeName>> = Object.freeze({
  GET: 'VISUALIZAR', HEAD: 'VISUALIZAR', POST: 'INSERIR', PUT: 'ALTERAR', DELETE: 'EXCLUIR',
})

/**
 * A porta da tela do grupo Super DELEGÁVEL (D-PV11): o super passa sempre; usuário da Setes (admin inclusive) só com o verbo marcado pelo
 * Super na `vw_user_access`; outra instituição: a tela não existe (403). Banco fora → o erro segue ao handler (5xx), nunca libera.
 */
export function delegatedSuperGuard(interfaceKey: string, q: Queryable = pool): RequestHandler {
  return async (req, res, next) => {
    const s = req.institution
    if (!s) { res.status(401).json({ error: 'Não autenticado', code: ErrorCodes.UNAUTHORIZED, fields: [] }); return }
    if (isSuper(s)) { next(); return }
    const privilege = PRIVILEGE_BY_METHOD[req.method.toUpperCase()]
    try {
      if (privilege && isOwnVendorInstitution(s.institutionId) && await hasPrivilege(s, interfaceKey, privilege, q)) { next(); return }
    } catch (err) { next(err); return }
    logger.warn('Privilégio negado pela porta delegada', {
      institutionId: s.institutionId, userId: s.userId, profile: s.profile, interface: interfaceKey, privilege: privilege ?? null, method: req.method,
    })
    res.status(403).json({ error: 'Sem permissão para esta ação', code: ErrorCodes.FORBIDDEN, fields: [] })
  }
}
