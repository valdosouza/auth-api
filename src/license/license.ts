// A LICENÇA (o vínculo estabelecimento × interfaces) na auth-api (auth-api:AUTH.E2.P4, mudança 8).
// Origem: `setes-api src/shared/institution-interfaces/index.ts:38-266` (as estruturais, `readStructuralCatalog`,
// `ensureStructuralInterfaces`, `grantStructuralInterfacesToActive`, `isSellableInterface`, `getInstitutionSchemaName`, `describeInterface`,
// `listInterfacesWithGrant`, `setInstitutionInterfaceLink`, `listClientInstitutions`), `src/modules/admin/admin.service.ts:17-35`,
// `src/modules/institution-interfaces/institution-interfaces.service.ts` e `src/modules/institutions/institutions.repository.ts:409-414`
// @ `aa94dc0`. CÓPIA GÊMEA DE TRANSIÇÃO — morre no setes-api na janela (`setes-api:AUTH.E7.P2`).
// Diferenças da cópia:
//   - a escrita passa por `withAccessWrite` e pelas procedures da D-AU26 (`sp_license_lock` — a leitura travante como DEFINER —,
//     `sp_license_upsert`, `sp_license_insert_missing`); o serviço só LÊ o schema do cliente;
//   - o passo de boot das estruturais (T4) só escreve com o fato da janela; sem ele não escreve e avisa no log;
//   - o central pelo nome validado (`central()`), o schema pelo validador ÚNICO (D-AU26).
import pool, { Queryable } from '../db/connection'
import { central } from '../db/central'
import { tenantSchemaSql } from '../db/tenant-schema'
import { HttpError, ErrorCodes } from '../http/errors'
import { ListQuery, PagedRows, escapeLike } from '../list'
import { SETES_INSTITUTION_ID, isOwnVendorInstitution } from '../http/guards'
import { withAccessWrite, isCutoverPendingSignal, CUTOVER_TABLE } from '../access-write/with-access-write'
import { lockLicense, upsertLicense, insertMissingLicenses } from '../tenant-write/tenant-write.repository'
import { logger } from '../log'
import type { Pool } from 'mysql2/promise'

/** As telas ESTRUTURAIS do cliente (D-PV35, D-PV54): todo cliente as tem; a porta delegada não as revoga. */
export const STRUCTURAL_INTERFACE_KEYS: readonly string[] = [
  'users', 'modules', 'interface-configs', 'establishment', 'interface-fields', 'general-configs',
]

export function isStructuralInterface(interfaceKey: string | null | undefined): boolean {
  return interfaceKey != null && STRUCTURAL_INTERFACE_KEYS.includes(interfaceKey)
}

export interface InterfaceDescriptor {
  id: number; key: string | null; kind: string | null; groupDefault: string | null
  /** A marca "tela só da Setes" (`vendor_only`, auth-api:AUTH.E4.P1, PM-33): 'S' da Setes, 'N' do cliente. */
  vendorOnly: string | null
}

/**
 * VENDÁVEL (D-PV35): tela ('T') ou recurso ('R') do CLIENTE — a marca `vendor_only` = 'N' do catálogo central (auth-api:AUTH.E4.P1,
 * PM-33, SETES-APP#40). O grupo padrão é só rótulo e não entra mais na conta.
 */
export function isSellableInterface(i: Pick<InterfaceDescriptor, 'kind' | 'vendorOnly'> & { groupDefault?: string | null }): boolean {
  return (i.kind === 'T' || i.kind === 'R') && i.vendorOnly === 'N'
}

export interface InterfaceGrantRow { id: number; description: string | null; groupDefault: string | null; kind: string | null; granted: boolean }
export interface InterfaceLinkChange { interfaceId: number; linked: boolean; changed: boolean }
export interface ClientInstitutionRow { id: number; name: string | null; active: string }
export interface StructuralCatalog { ids: { id: number; key: string }[]; missingKeys: string[] }

// ── leituras ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

export async function getInstitutionSchemaName(institutionId: number, q: Queryable = pool): Promise<string | null> {
  const [rows] = await q.query<any[]>(`SELECT schema_name AS schemaName FROM ${central()}.tb_institution WHERE id = ? AND deleted = 'N'`, [institutionId])
  return (rows as any[])[0]?.schemaName ?? null
}

/** Uma interface VIVA do catálogo central (null = não existe ou excluída). */
export async function describeInterface(interfaceId: number, q: Queryable = pool): Promise<InterfaceDescriptor | null> {
  const [rows] = await q.query<any[]>(
    `SELECT id, i18n_key AS interfaceKey, kind, group_default AS groupDefault, vendor_only AS vendorOnly
     FROM ${central()}.tb_interface WHERE id = ? AND deleted = 'N'`, [interfaceId])
  const r = (rows as any[])[0]
  if (!r) return null
  return { id: Number(r.id), key: r.interfaceKey ?? null, kind: r.kind ?? null, groupDefault: r.groupDefault ?? null, vendorOnly: r.vendorOnly ?? null }
}

/** Catálogo (central) + a situação do contrato do estabelecimento ALVO (pela chave dele — D-GE4). */
export async function listInterfacesWithGrant(
  schemaName: string, institutionId: number, opts: { sellableOnly?: boolean } = {}, q: Queryable = pool,
): Promise<InterfaceGrantRow[]> {
  const s = tenantSchemaSql(schemaName)
  // vendável pela marca (auth-api:AUTH.E4.P1): a mesma regra do `isSellableInterface`
  const sellable = opts.sellableOnly ? ` AND i.kind IN ('T', 'R') AND i.vendor_only = 'N'` : ''
  const params: unknown[] = [institutionId]
  const [rows] = await q.query<any[]>(
    `SELECT i.id, i.description, i.group_default AS groupDefault, i.kind,
            CASE WHEN ihi.tb_interface_id IS NOT NULL THEN TRUE ELSE FALSE END AS granted
     FROM ${central()}.tb_interface i
     LEFT JOIN ${s}.tb_institution_has_interface ihi
       ON (ihi.tb_interface_id = i.id AND ihi.tb_institution_id = ? AND ihi.active = 'S' AND ihi.deleted = 'N')
     WHERE i.deleted = 'N'${sellable}
     ORDER BY i.group_default, i.description`,
    params
  )
  return (rows as any[]).map(r => ({ ...r, granted: Boolean(Number(r.granted)) }))
}

/** Estabelecimentos clientes, PAGINADO; `excludeId` tira um (a tela delegada não mostra a própria Setes — D-PV11 (c)/D-PV38). */
export async function listClientInstitutions(query: ListQuery, excludeId: number | null, q: Queryable = pool): Promise<PagedRows<ClientInstitutionRow>> {
  const like = query.filter ? `%${escapeLike(query.filter)}%` : null
  const where =
    `FROM ${central()}.tb_institution i
     INNER JOIN ${central()}.tb_entity e ON e.id = i.id
     WHERE i.deleted = 'N'
       AND (? IS NULL OR i.id <> ?)
       AND (? IS NULL OR e.nick_trade LIKE ? OR e.name_company LIKE ?)`
  const params = [excludeId, excludeId, like, like, like]
  const [rows] = await q.query<any[]>(
    `SELECT i.id, COALESCE(NULLIF(e.nick_trade, ''), e.name_company) AS name, i.active
     ${where}
     ORDER BY name, i.id
     LIMIT ? OFFSET ?`,
    [...params, query.pageSize, query.offset]
  )
  const [count] = await q.query<any[]>(`SELECT COUNT(*) AS total ${where}`, params)
  return {
    rows: (rows as any[]).map(r => ({ id: Number(r.id), name: r.name ?? null, active: String(r.active) })),
    total: Number((count as any[])[0].total),
  }
}

/** As estruturais VIVAS do catálogo central (id e chave), em ordem de id. */
export async function readStructuralCatalog(q: Queryable = pool): Promise<StructuralCatalog> {
  const [rows] = await q.query<any[]>(
    `SELECT id, i18n_key AS interfaceKey FROM ${central()}.tb_interface WHERE i18n_key IN (?) AND deleted = 'N' ORDER BY id`, [STRUCTURAL_INTERFACE_KEYS])
  const ids = (rows as any[]).map(r => ({ id: Number(r.id), key: String(r.interfaceKey) }))
  const found = new Set(ids.map(r => r.key))
  return { ids, missingKeys: STRUCTURAL_INTERFACE_KEYS.filter(k => !found.has(k)) }
}

async function activeInstitutions(q: Queryable): Promise<{ id: number; schemaName: string }[]> {
  const [rows] = await q.query<any[]>(
    `SELECT id, schema_name AS schemaName FROM ${central()}.tb_institution WHERE active = 'S' AND deleted = 'N' ORDER BY id`)
  return (rows as any[]).map(r => ({ id: Number(r.id), schemaName: String(r.schemaName) }))
}

// ── escritas (dentro de withAccessWrite, pelas procedures) ──────────────────────────────────────────────────────────────────────────

/**
 * D-PV34 — UMA marca do contrato, regra ÚNICA das duas portas: interface VIVA do catálogo (400 no campo `interfaceId`), leitura travante
 * da linha (`sp_license_lock` — duas marcas no mesmo par se serializam), idempotente (o concedido / o revogado não escreve).
 */
export async function setInstitutionInterfaceLink(
  schemaName: string, institutionId: number, interfaceId: number, linked: boolean,
): Promise<InterfaceLinkChange> {
  if (!(await describeInterface(interfaceId))) {
    throw new HttpError(400, 'Interface fora do catálogo',
      [{ field: 'interfaceId', message: `Fora do catálogo: ${interfaceId}` }], ErrorCodes.VALIDATION_FAILED)
  }
  return withAccessWrite(async conn => {
    const row = await lockLicense(conn, schemaName, institutionId, interfaceId)
    const current = Boolean(row) && row!.active === 'S' && row!.deleted === 'N'
    if (current === linked) return { interfaceId, linked, changed: false }
    await upsertLicense(conn, schemaName, institutionId, interfaceId, linked)
    return { interfaceId, linked, changed: true }
  })
}

/**
 * D-TM29/D-TM31 — as ESTRUTURAIS que FALTAM ao estabelecimento (regra única do onboarding e do boot): só cria; a existente — viva,
 * revogada ou apagada — não muda (A-TM11). A escrita é `insertMissingLicenses` (a procedure), sempre dentro de `withAccessWrite`.
 */
function structuralIds(catalog: StructuralCatalog): number[] {
  return catalog.ids.map(r => r.id)
}

/** A rota do onboarding (`POST /v1/institutions/:id/structural-interfaces`, super): as estruturais do estabelecimento novo. */
export async function grantStructuralInterfaces(institutionId: number): Promise<{ catalog: number; created: number; missingKeys: string[] }> {
  const schemaName = await resolveTargetSchema(institutionId)
  const catalog = await readStructuralCatalog()
  if (catalog.ids.length === 0) return { catalog: 0, created: 0, missingKeys: catalog.missingKeys }
  const created = await withAccessWrite(async conn => insertMissingLicenses(conn, schemaName, institutionId, structuralIds(catalog)))
  return { catalog: catalog.ids.length, created, missingKeys: catalog.missingKeys }
}

/**
 * D-TM29 — o PASSO DO BOOT (T4): concede as estruturais que faltam a CADA estabelecimento ativo, numa transação só, pelo pool do boot.
 * SEM o fato da janela não escreve nada e avisa no log (a auth-api sobe: até a janela quem concede é o setes-api). Estrutural fora do
 * catálogo = AVISO no resumo; outro erro de banco derruba o boot (o passo é idempotente — o boot seguinte completa).
 */
export async function grantStructuralInterfacesToActive(bootPool: Pool): Promise<string> {
  // sem o fato, nem LÊ o central: o boot antes da janela não depende do GRANT de leitura do registro (gates 2026-12-13). Leitura simples:
  // quem decide é a leitura TRAVANTE dentro de `withAccessWrite` abaixo (o fato gravado entre as duas só adia a concessão ao boot seguinte)
  const [fact] = await bootPool.query<any[]>(`SELECT cutover_at AS cutoverAt FROM ${CUTOVER_TABLE} WHERE id = 1`)
  if (!(fact as any[])[0]?.cutoverAt) return skippedWithoutFact()
  const institutions = await activeInstitutions(bootPool)
  const catalog = await readStructuralCatalog(bootPool)
  let created = 0
  const touched: string[] = []
  try {
    if (catalog.ids.length > 0) {
      await withAccessWrite(async conn => {
        for (const r of institutions) {
          const n = await insertMissingLicenses(conn, r.schemaName, r.id, structuralIds(catalog))
          created += n
          if (n > 0) touched.push(`${r.id}:+${n}`)
        }
      }, bootPool)
    }
  } catch (err) {
    if (err instanceof HttpError && err.code === ErrorCodes.ACCESS_WRITE_CUTOVER_PENDING || isCutoverPendingSignal(err)) return skippedWithoutFact()
    throw err
  }
  return `${institutions.length} estabelecimento(s) ativo(s), ${created} concessão(ões) nova(s)${touched.length ? ` [${touched.join(' ')}]` : ''}`
    + (catalog.missingKeys.length ? ` — AVISO: fora do catálogo central: ${catalog.missingKeys.join(', ')}` : '')
}

function skippedWithoutFact(): string {
  logger.warn('Estruturais não concedidas no boot', { reason: 'ACCESS_WRITE_CUTOVER_PENDING' })
  return 'sem o fato da janela: nenhuma estrutural concedida — até a janela concede o setes-api'
}

// ── as duas portas ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────

async function resolveTargetSchema(institutionId: number): Promise<string> {
  const schemaName = await getInstitutionSchemaName(institutionId)
  if (!schemaName) throw new HttpError(404, `Estabelecimento ${institutionId} não encontrado`, undefined, ErrorCodes.NOT_FOUND)
  return schemaName
}

/** A porta do Super (aba Interfaces do cadastro de Estabelecimento): o catálogo inteiro. */
export async function getInstitutionInterfaces(institutionId: number): Promise<InterfaceGrantRow[]> {
  return listInterfacesWithGrant(await resolveTargetSchema(institutionId), institutionId)
}

export async function setInstitutionInterface(institutionId: number, interfaceId: number, linked: boolean): Promise<InterfaceLinkChange> {
  return setInstitutionInterfaceLink(await resolveTargetSchema(institutionId), institutionId, interfaceId, linked)
}

/** A porta DELEGADA (D-PV11): quem chega passou pela guarda delegada; a própria Setes só pelo Super (D-PV11 (c)/D-PV38). */
export interface DelegatedScope { isSuper: boolean; userId: number }

export async function fetchClients(query: ListQuery, scope: DelegatedScope): Promise<PagedRows<ClientInstitutionRow>> {
  return listClientInstitutions(query, scope.isSuper ? null : SETES_INSTITUTION_ID)
}

function assertNotOwnVendor(institutionId: number, scope: DelegatedScope): void {
  if (isOwnVendorInstitution(institutionId) && !scope.isSuper) {
    throw new HttpError(403, 'As interfaces da própria Setes só o Super lê e altera', [], ErrorCodes.SETES_INTERFACES_SUPER_ONLY)
  }
}

export async function fetchGrants(institutionId: number, scope: DelegatedScope): Promise<InterfaceGrantRow[]> {
  assertNotOwnVendor(institutionId, scope)
  return listInterfacesWithGrant(await resolveTargetSchema(institutionId), institutionId, { sellableOnly: true })
}

export async function saveClientGrant(
  institutionId: number, interfaceId: number, linked: boolean, scope: DelegatedScope,
): Promise<InterfaceLinkChange> {
  assertNotOwnVendor(institutionId, scope)
  const schemaName = await resolveTargetSchema(institutionId)
  const iface = await describeInterface(interfaceId)
  if (!iface) {
    throw new HttpError(400, 'Interface fora do catálogo',
      [{ field: 'interfaceId', message: `Fora do catálogo: ${interfaceId}` }], ErrorCodes.VALIDATION_FAILED)
  }
  if (!isSellableInterface(iface)) {
    throw new HttpError(400, 'A porta delegada só vincula interfaces vendáveis (só telas do cliente)',
      [{ field: 'interfaceId', message: `Interface ${iface.key ?? interfaceId} não é vendável` }], ErrorCodes.INTERFACE_NOT_SELLABLE)
  }
  if (!linked && isStructuralInterface(iface.key)) {
    throw new HttpError(409, 'Interface estrutural não se revoga pela porta delegada — só o Super, pelo cadastro do Estabelecimento',
      [{ field: 'interfaceId', message: `Interface ${iface.key} é estrutural` }], ErrorCodes.INTERFACE_STRUCTURAL_LOCKED)
  }
  return setInstitutionInterfaceLink(schemaName, institutionId, interfaceId, linked)
}
