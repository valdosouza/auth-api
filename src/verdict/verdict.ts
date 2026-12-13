// O VEREDITO EM LOTE para o app (auth-api:AUTH.E2.P5, mudança 4; D-AU3): `GET /v1/access` devolve, da sessão viva, o perfil, o "sou admin ou
// super" e, por interface, os verbos PERMITIDOS — uma leitura da `vw_user_access` do schema da sessão (a mesma do `accessRows` do núcleo,
// `fiscal-api` afbe0ca `src/access/access.ts`). O arranjo do menu (módulos, grupos, posição) segue no setes-api (D-AU1/D-AU2): aqui só o
// veredito por tela. Sem cache (D-AU8). Verbo fora do vocabulário e chave fora da forma canônica ficam fora (falha fechada).
import pool, { Queryable } from '../db/connection'
import { tenantSchemaSql } from '../db/tenant-schema'
import { HttpError, ErrorCodes } from '../http/errors'
import { isAdmin, isSuper } from '../http/guards'
import { logger } from '../log'
import { INTERFACE_KEY_FORM, PRIVILEGE_ID, type PrivilegeName } from '../registry/registry-guard'
import type { AccessProfile, LiveSession } from '../access/session'

/** Uma tela e os verbos que o usuário EXERCE nela (na ordem dos ids do catálogo). */
export interface AccessVerdictInterface {
  interfaceId: number
  interfaceKey: string
  privileges: PrivilegeName[]
}

/** A resposta do `GET /v1/access` — o contrato com o app (`contract/access-vector.json`). */
export interface AccessVerdictResponse {
  profile: AccessProfile
  vendor: boolean
  isSuper: boolean
  isAdmin: boolean
  interfaces: AccessVerdictInterface[]
}

export interface AccessRow { tb_interface_id: number | string; interface_key: string; privilege: string }

/** Agrupa as linhas da view: interfaces pela chave, verbos pelo id; descarta o que está fora do vocabulário ou da forma. */
export function groupAccessRows(rows: readonly AccessRow[]): AccessVerdictInterface[] {
  const byKey = new Map<string, { id: number; privs: Set<PrivilegeName> }>()
  for (const r of rows) {
    const key = String(r.interface_key)
    const priv = String(r.privilege)
    const id = Number(r.tb_interface_id)
    if (!INTERFACE_KEY_FORM.test(key) || !Object.prototype.hasOwnProperty.call(PRIVILEGE_ID, priv) || !Number.isSafeInteger(id) || id <= 0) continue
    const e = byKey.get(key) ?? { id, privs: new Set<PrivilegeName>() }
    if (e.id !== id) continue                                      // chave com dois ids = catálogo adulterado: fica o primeiro
    e.privs.add(priv as PrivilegeName)
    byKey.set(key, e)
  }
  return [...byKey.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([interfaceKey, e]) => ({
      interfaceId: e.id, interfaceKey,
      privileges: [...e.privs].sort((a, b) => PRIVILEGE_ID[a] - PRIVILEGE_ID[b]),
    }))
}

/** O veredito da sessão. Falha de leitura = 503 SESSION_UNAVAILABLE (nunca lista vazia — a lista vazia diria "sem acesso"). */
export async function accessVerdict(s: LiveSession, q: Queryable = pool): Promise<AccessVerdictResponse> {
  const schema = tenantSchemaSql(s.schemaName)
  let rows: AccessRow[]
  try {
    ;[rows] = await q.query<any[]>(
      `SELECT tb_interface_id, interface_key, privilege FROM ${schema}.vw_user_access WHERE tb_user_id = ? AND tb_institution_id = ?`,
      [s.userId, s.institutionId]) as any
  } catch (err) {
    try { logger.error('Veredito não pôde ser lido', { message: err instanceof Error ? err.message : String(err) }) } catch { /* nunca derruba */ }
    throw new HttpError(503, 'Serviço indisponível — tente novamente', undefined, ErrorCodes.SESSION_UNAVAILABLE)
  }
  return {
    profile: s.profile, vendor: s.vendor, isSuper: isSuper(s), isAdmin: isAdmin(s),
    interfaces: groupAccessRows(Array.isArray(rows) ? rows : []),
  }
}
