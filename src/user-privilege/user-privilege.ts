// A CONCESSÃO de privilégios ao usuário, POR ESTABELECIMENTO (auth-api:AUTH.E2.P4, mudança 10).
// Origem: `setes-api src/modules/users/users.service.ts:285-427` (`resolvePrivilegeTarget`, `assertUserLinkedTo`, ADMIN_PROFILE_INTERFACE_KEYS,
// `fetchUserPrivileges`, `saveUserPrivileges`, `withVisualizar`), `src/modules/users/users.repository.ts:312-438` (`listUserPrivileges`,
// `groupByInterface`, `listDelegableSuperPrivileges`, `findInterfaceKey`, `listInterfaceCatalogPrivilegeIds`),
// `src/shared/auth/delegable-interfaces.ts` e `src/shared/auth/privileges.ts:12` @ `aa94dc0`. CÓPIA GÊMEA DE TRANSIÇÃO — morre no setes-api na
// janela (`setes-api:AUTH.E7.P2`). Diferenças: a escrita é a procedure `sp_user_privilege_set` (D-AU26 — a lista inteira é a autoridade:
// concede a lista, desliga as demais; vazia desliga tudo), dentro de `withAccessWrite`; o schema pelo validador ÚNICO; o central pelo nome
// validado. O SQL de leitura nomeia a institution (D-GE3 — a concessão da matriz nunca vale na filial).
// auth-api:AUTH.E2.P5 (mudança 3; D-AU29): o par que EXISTE sai da `vw_interface_privilege` do central — a MESMA regra que a `vw_user_access`
// lê (o registrado vivo OU o CONFIGURAR derivado de config/campo vivo), num SQL só (`src/access-views/text.ts`). Consequência: a tela e a
// validação do salvar deixam de ver verbo com espaço à direita e par de interface excluída (a view os tira — ficha do P5, §5).
import pool, { Queryable } from '../db/connection'
import { central } from '../db/central'
import { tenantSchemaSql } from '../db/tenant-schema'
import { HttpError, ErrorCodes } from '../http/errors'
import { isOwnVendorInstitution } from '../http/guards'
import { withAccessWrite } from '../access-write/with-access-write'
import { retryOnDeadlock } from '../registry/catalog-unique'
import { setUserPrivileges } from '../tenant-write/tenant-write.repository'
import { userExists, userLinkedToInstitution, findInstitutionSchema } from '../users/users.repository'
import type { UserScope } from '../users/users.service'

/** O VISUALIZAR do catálogo central (`tb_privilege.id` 6 — D-PV51/D-PV58). */
export const PRIVILEGE_VISUALIZAR = 6

/** D-PV11 (d): as telas do grupo Super DELEGÁVEIS — a lista fechada. */
export const DELEGABLE_SUPER_INTERFACES: readonly string[] = ['institution-interfaces']
export function isDelegableSuperInterface(interfaceKey: string | null | undefined): boolean {
  return interfaceKey != null && DELEGABLE_SUPER_INTERFACES.includes(interfaceKey)
}

/** D-PV5: telas do PERFIL admin (`users`, `establishment`) — não se concedem por privilégio, nem a listagem as mostra. */
export const ADMIN_PROFILE_INTERFACE_KEYS: readonly string[] = ['users', 'establishment']

export interface UserPrivilegeGrant { privilegeId: number; description: string; granted: 'S' | 'N' }
export interface UserInterfacePrivileges {
  interfaceId: number; description: string; i18nKey: string | null; groupDefault: string | null; moduleNames: string | null
  privileges: UserPrivilegeGrant[]
}

// ── leituras ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

function groupByInterface(rows: any[]): UserInterfacePrivileges[] {
  const byInterface = new Map<number, UserInterfacePrivileges>()
  for (const row of rows) {
    let entry = byInterface.get(Number(row.interfaceId))
    if (!entry) {
      entry = { interfaceId: Number(row.interfaceId), description: row.description, i18nKey: row.i18nKey, groupDefault: row.groupDefault,
        moduleNames: row.moduleNames, privileges: [] }
      byInterface.set(Number(row.interfaceId), entry)
    }
    entry.privileges.push({ privilegeId: Number(row.privilegeId), description: row.privilegeDescription, granted: row.granted as 'S' | 'N' })
  }
  return Array.from(byInterface.values())
}

/** As interfaces CONTRATADAS pelo estabelecimento × o catálogo de privilégios × a concessão ao usuário NESTE estabelecimento. */
export async function listUserPrivileges(
  schemaName: string, institutionId: number, userId: number, excludedKeys: readonly string[], q: Queryable = pool,
): Promise<UserInterfacePrivileges[]> {
  const s = tenantSchemaSql(schemaName)
  const [rows] = await q.query<any[]>(
    `SELECT i.id AS interfaceId, i.description, i.i18n_key AS i18nKey, i.group_default AS groupDefault,
            (SELECT GROUP_CONCAT(m.description ORDER BY m.description SEPARATOR ', ')
               FROM ${s}.tb_module_has_interface mhi
               JOIN ${s}.tb_module m ON m.id = mhi.tb_module_id AND m.deleted = 'N'
              WHERE mhi.tb_interface_id = i.id AND mhi.deleted = 'N' AND mhi.active = 'S') AS moduleNames,
            ip.tb_privilege_id AS privilegeId, ip.privilege AS privilegeDescription,
            CASE WHEN uhp.tb_user_id IS NULL THEN 'N' ELSE 'S' END AS granted
       FROM ${s}.tb_institution_has_interface ihi
       INNER JOIN ${central()}.tb_interface i ON i.id = ihi.tb_interface_id AND i.deleted = 'N'
       INNER JOIN ${central()}.vw_interface_privilege ip ON ip.tb_interface_id = i.id
       LEFT JOIN ${s}.tb_user_has_privilege uhp
         ON uhp.tb_user_id = ? AND uhp.tb_institution_id = ? AND uhp.tb_interface_id = i.id AND uhp.tb_privilege_id = ip.tb_privilege_id
        AND uhp.active = 'S' AND uhp.deleted = 'N'
      WHERE ihi.tb_institution_id = ? AND ihi.active = 'S' AND ihi.deleted = 'N'
        AND i.i18n_key NOT IN (?)
      ORDER BY i.description, ip.tb_privilege_id`,
    [userId, institutionId, institutionId, excludedKeys.length > 0 ? excludedKeys : ['']]
  )
  return groupByInterface(rows as any[])
}

/** D-PV11: as telas do grupo Super DELEGÁVEIS (fora do contrato), com o catálogo delas e o que o usuário já tem NESTE estabelecimento. */
export async function listDelegableSuperPrivileges(
  schemaName: string, institutionId: number, userId: number, keys: readonly string[], q: Queryable = pool,
): Promise<UserInterfacePrivileges[]> {
  if (keys.length === 0) return []
  const s = tenantSchemaSql(schemaName)
  const [rows] = await q.query<any[]>(
    `SELECT i.id AS interfaceId, i.description, i.i18n_key AS i18nKey, i.group_default AS groupDefault, NULL AS moduleNames,
            ip.tb_privilege_id AS privilegeId, ip.privilege AS privilegeDescription,
            CASE WHEN uhp.tb_user_id IS NULL THEN 'N' ELSE 'S' END AS granted
       FROM ${central()}.tb_interface i
       INNER JOIN ${central()}.vw_interface_privilege ip ON ip.tb_interface_id = i.id
       LEFT JOIN ${s}.tb_user_has_privilege uhp
         ON uhp.tb_user_id = ? AND uhp.tb_institution_id = ? AND uhp.tb_interface_id = i.id AND uhp.tb_privilege_id = ip.tb_privilege_id
        AND uhp.active = 'S' AND uhp.deleted = 'N'
      WHERE i.deleted = 'N' AND i.i18n_key IN (?)
      ORDER BY i.description, ip.tb_privilege_id`,
    [userId, institutionId, keys]
  )
  return groupByInterface(rows as any[])
}

/** A interface PELO ID, viva ou excluída (null = o id não existe) — o serviço decide com a chave E o estado (gate socrático da D-PV11). */
export async function findInterfaceKey(interfaceId: number, q: Queryable = pool): Promise<{ key: string | null; deleted: boolean } | null> {
  const [rows] = await q.query<any[]>(`SELECT i18n_key AS i18nKey, deleted FROM ${central()}.tb_interface WHERE id = ? LIMIT 1`, [interfaceId])
  const r = (rows as any[])[0]
  return r ? { key: r.i18nKey ?? null, deleted: r.deleted === 'S' } : null
}

/** Ids dos privilégios que EXISTEM para a interface (registrados ou o CONFIGURAR derivado — a `vw_interface_privilege`, D-AU29). */
export async function listInterfaceCatalogPrivilegeIds(interfaceId: number, q: Queryable = pool): Promise<number[]> {
  const [rows] = await q.query<any[]>(
    `SELECT tb_privilege_id AS privilegeId FROM ${central()}.vw_interface_privilege
      WHERE tb_interface_id = ?`, [interfaceId])
  return (rows as any[]).map(r => Number(r.privilegeId))
}

// ── a regra ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

interface PrivilegeTarget { institutionId: number; schemaName: string }

/** Alvo: o super escolhe o estabelecimento; o admin é FORÇADO ao do JWT. */
async function resolvePrivilegeTarget(scope: UserScope, requested: number | null): Promise<PrivilegeTarget> {
  if (!scope.isSuper) return { institutionId: scope.institutionId, schemaName: scope.schemaName }
  if (requested === null) {
    throw new HttpError(400, 'Informe o estabelecimento (institutionId)', [{ field: 'institutionId', message: 'Obrigatório para o super' }],
      ErrorCodes.VALIDATION_FAILED)
  }
  const schemaName = await findInstitutionSchema(requested)
  if (schemaName === null) throw new HttpError(404, 'Estabelecimento não encontrado', undefined, ErrorCodes.NOT_FOUND)
  return { institutionId: requested, schemaName }
}

async function assertUserLinkedTo(userId: number, target: PrivilegeTarget): Promise<void> {
  if (!(await userLinkedToInstitution(userId, target.institutionId))) {
    throw new HttpError(400, 'Usuário sem vínculo ativo com este estabelecimento — vincule antes de definir privilégios', [],
      ErrorCodes.VALIDATION_FAILED)
  }
}

export async function fetchUserPrivileges(scope: UserScope, userId: number, institutionId: number | null): Promise<UserInterfacePrivileges[]> {
  if (!(await userExists(userId))) throw new HttpError(404, 'Usuário não encontrado', undefined, ErrorCodes.NOT_FOUND)
  const target = await resolvePrivilegeTarget(scope, institutionId)
  await assertUserLinkedTo(userId, target)
  const rows = await listUserPrivileges(target.schemaName, target.institutionId, userId, [...ADMIN_PROFILE_INTERFACE_KEYS, ...DELEGABLE_SUPER_INTERFACES])
  // D-PV11 (b): a tela do Super delegável só aparece quando quem edita é o SUPER e o usuário é da Setes (D-PV37: predicado único)
  if (!scope.isSuper || !isOwnVendorInstitution(target.institutionId)) return rows
  return rows.concat(await listDelegableSuperPrivileges(target.schemaName, target.institutionId, userId, DELEGABLE_SUPER_INTERFACES))
}

/** D-PV58: lista com qualquer verbo e sem o VISUALIZAR → o VISUALIZAR entra (quando o catálogo da interface o tem — D-PV51). */
export function withVisualizar(privilegeIds: readonly number[], catalog: ReadonlySet<number>): number[] {
  const ids = [...new Set(privilegeIds)]
  if (ids.length > 0 && !ids.includes(PRIVILEGE_VISUALIZAR) && catalog.has(PRIVILEGE_VISUALIZAR)) ids.push(PRIVILEGE_VISUALIZAR)
  return ids
}

export async function saveUserPrivileges(
  scope: UserScope, userId: number, interfaceId: number, privilegeIds: number[], institutionId: number | null,
): Promise<void> {
  if (!(await userExists(userId))) throw new HttpError(404, 'Usuário não encontrado', undefined, ErrorCodes.NOT_FOUND)
  const target = await resolvePrivilegeTarget(scope, institutionId)
  await assertUserLinkedTo(userId, target)
  // interface inexistente ou EXCLUÍDA não se concede (falha fechado — soft-deletar a delegável não abre a trava abaixo)
  const found = await findInterfaceKey(interfaceId)
  if (!found || found.deleted) {
    throw new HttpError(400, 'Interface inexistente ou excluída do catálogo',
      [{ field: 'privilegeIds', message: `Interface ${interfaceId} fora do catálogo` }], ErrorCodes.VALIDATION_FAILED)
  }
  const key = found.key
  if (key !== null && ADMIN_PROFILE_INTERFACE_KEYS.includes(key)) {
    throw new HttpError(400, 'Esta tela é do perfil administrador — não se concede por privilégio',
      [{ field: 'privilegeIds', message: `A tela ${key} segue o perfil admin (não tem privilégio por usuário)` }], ErrorCodes.PRIVILEGE_ADMIN_PROFILE)
  }
  // D-PV11 (b)/(c): tela do Super delegável — SÓ o Super libera, e só para usuário da Setes
  if (isDelegableSuperInterface(key) && (!scope.isSuper || !isOwnVendorInstitution(target.institutionId))) {
    throw new HttpError(403, 'Esta tela do Super só o Super libera, e só para usuário da Setes',
      [{ field: 'privilegeIds', message: `A tela ${key} é delegável só pelo Super` }], ErrorCodes.SUPER_DELEGATION_SUPER_ONLY)
  }
  const catalog = new Set(await listInterfaceCatalogPrivilegeIds(interfaceId))
  const invalid = privilegeIds.filter(id => !catalog.has(id))
  if (invalid.length > 0) {
    throw new HttpError(400, 'Privilégio não definido para esta interface',
      [{ field: 'privilegeIds', message: `Fora do catálogo da interface: ${invalid.join(', ')}` }], ErrorCodes.VALIDATION_FAILED)
  }
  // D-PV57/D-PV58: todo verbo leva o VISUALIZAR da MESMA interface; a lista gravada é a autoridade (D-PV59: vazia = sem a tela)
  const granted = withVisualizar(privilegeIds, catalog)
  await retryOnDeadlock(() => withAccessWrite(async conn => setUserPrivileges(conn, target.schemaName, target.institutionId, userId, interfaceId, granted)))
}
