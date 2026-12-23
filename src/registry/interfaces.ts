// Origem: `setes-api src/modules/interfaces/{interfaces.dto,interfaces.interface,interfaces.repository,interfaces.service,
// interfaces.controller,interfaces.routes}.ts` @ `aa94dc0` — o CRUD de `tb_interface` + `tb_interface_has_privilege`, SEM a seção de
// configurações (`/:id/configs`, `upsertInterfaceConfig`, `softDeleteInterfaceConfig`), que fica no setes-api.
// CÓPIA GÊMEA DE TRANSIÇÃO — morre no setes-api na janela (`setes-api:AUTH.E7.P2`).
// Diferenças da cópia (auth-api:AUTH.E2.P4, mudança 6):
//   - toda escrita passa por `withAccessWrite`; `syncInterfacePrivileges` roda na MESMA transação do `tb_interface` (no setes-api roda
//     depois, fora dela — achado registrado na árvore: a falha no meio deixava a interface gravada sem os pares);
//   - a guarda recebe a DECLARAÇÃO (`registryDeclaration()` — sem ela, 503) e, pela D-AU29, não exige o CONFIGURAR por config/campo;
//   - o central pelo nome validado (`central()`); as rotas sob `/v1/interfaces`, atrás do `authMiddleware` + `superGuard`.
import { Router, Request, Response } from 'express'
import { z } from 'zod'
import pool, { Queryable } from '../db/connection'
import { central } from '../db/central'
import { HttpError, ErrorCodes } from '../http/errors'
import { handleError, parseBody, parseId } from '../http/controller-utils'
import { ListQuery, PagedRows, SearchCriterion, PublicSearchCriterion, escapeLike, publicCriteria, parseListQuery, pagedEnvelope } from '../list'
import { assertClientRequired } from '../field-config'
import { withAccessWrite } from '../access-write/with-access-write'
import {
  interfaceCatalogViolations, assertNoCatalogViolation, CatalogViolation, InterfaceCatalogState, INTERFACE_KEY_PATTERN, RegistryDeclaration,
} from './registry-guard'
import { catalogUniqueViolated, retryOnDeadlock } from './catalog-unique'
import { registryDeclaration } from './declaration'
import { insertInterface, updateInterface, deleteInterface, syncInterfacePrivileges } from './registry.repository'
import { logger } from '../log'

export const interfaceDto = z.object({
  groupDefault: z.string().max(100).nullable().optional(),
  i18nKey:      z.string().max(100).regex(INTERFACE_KEY_PATTERN, 'Chave técnica em inglês: começa por letra; minúsculas, dígitos e hífen (ex.: bank-slips)').nullable().optional(),
  description:  z.string().min(1).max(100),
  kind:         z.enum(['T', 'R']).nullable().optional(),
  // a marca "tela só da Setes" (auth-api:AUTH.E4.P1, PM-33): na ALTERAÇÃO é opcional (ausente = fica a que está)
  vendorOnly:   z.enum(['S', 'N']).optional(),
  position:     z.string().max(10).nullable().optional(),
  privilegeIds: z.array(z.number().int().positive()).optional(),
})

/**
 * A CRIAÇÃO pede a marca (auth-api:AUTH.E4.P1, PM-33): a coluna `setes_central.tb_interface.vendor_only` é NOT NULL sem DEFAULT (script
 * central 89 do setes-api:MENU.E3.P6) — quem cria a tela diz de quem ela é. Sem ela, o 400 do `parseBody`, antes do motor de campos.
 */
export const interfaceCreateDto = interfaceDto.extend({ vendorOnly: z.enum(['S', 'N']) })

export interface InterfaceRow {
  id: number; groupDefault: string | null; i18nKey: string | null; description: string | null; kind: string | null
  vendorOnly: string | null; position: string | null; privilegeIds: number[]
}

export interface InterfaceInput {
  groupDefault?: string | null; i18nKey?: string | null; description: string; kind?: 'T' | 'R' | null; position?: string | null
  /** A marca "tela só da Setes" (auth-api:AUTH.E4.P1, PM-33): 'S' da Setes, 'N' do cliente; ausente na alteração = fica a que está. */
  vendorOnly?: 'S' | 'N'
}

export const INTERFACE_SEARCH_CRITERIA: readonly SearchCriterion[] = [
  { key: 'description', kind: 'text', labelKey: 'search.interfaces.description', expr: 'i.description' },
  { key: 'groupDefault', kind: 'text', labelKey: 'search.interfaces.groupDefault', expr: 'i.group_default' },
  { key: 'i18nKey', kind: 'text', labelKey: 'search.interfaces.i18nKey', expr: 'i.i18n_key' },
  { key: 'kind', kind: 'options', labelKey: 'search.interfaces.kind', expr: 'i.kind', options: ['T', 'R'] },
]

// ── repositório ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

async function privilegeIdsByInterface(interfaceIds: number[], q: Queryable): Promise<Map<number, number[]>> {
  const map = new Map<number, number[]>()
  if (interfaceIds.length === 0) return map
  const [rows] = await q.query<any[]>(
    `SELECT tb_interface_id AS interfaceId, tb_privilege_id AS privilegeId
     FROM ${central()}.tb_interface_has_privilege
     WHERE deleted = 'N' AND active = 'S' AND tb_interface_id IN (?)
     ORDER BY tb_privilege_id`,
    [interfaceIds]
  )
  for (const row of rows as any[]) {
    const list = map.get(row.interfaceId) ?? []
    list.push(row.privilegeId)
    map.set(row.interfaceId, list)
  }
  return map
}

export async function listInterfaces(query: ListQuery, q: Queryable = pool): Promise<PagedRows<InterfaceRow>> {
  const like = query.filter ? `%${escapeLike(query.filter)}%` : null
  const where =
    `FROM ${central()}.tb_interface i
     WHERE i.deleted = 'N'
       AND (? IS NULL OR i.description LIKE ? OR i.i18n_key LIKE ? OR i.group_default LIKE ?)${query.criteria.sql}`
  const params = [like, like, like, like, ...query.criteria.params]
  const [rows] = await q.query<any[]>(
    `SELECT i.id, i.group_default AS groupDefault, i.i18n_key AS i18nKey, i.description, i.kind, i.vendor_only AS vendorOnly, i.\`position\`
     ${where}
     ORDER BY i.description, i.id
     LIMIT ? OFFSET ?`,
    [...params, query.pageSize, query.offset]
  )
  const [count] = await q.query<any[]>(`SELECT COUNT(*) AS total ${where}`, params)
  const privileges = await privilegeIdsByInterface((rows as any[]).map(r => r.id), q)
  return {
    rows: (rows as any[]).map(row => ({ ...row, privilegeIds: privileges.get(row.id) ?? [] })),
    total: Number((count as any[])[0].total),
  }
}

export async function getInterface(id: number, q: Queryable = pool): Promise<InterfaceRow | null> {
  const [rows] = await q.query<any[]>(
    `SELECT i.id, i.group_default AS groupDefault, i.i18n_key AS i18nKey, i.description, i.kind, i.vendor_only AS vendorOnly, i.\`position\`
     FROM ${central()}.tb_interface i
     WHERE i.id = ? AND i.deleted = 'N'`,
    [id]
  )
  const row = (rows as any[])[0]
  if (!row) return null
  const privileges = await privilegeIdsByInterface([id], q)
  return { ...row, privilegeIds: privileges.get(id) ?? [] }
}

/** As interfaces — VIVAS E EXCLUÍDAS — com esta chave, na colação da coluna (a do UNIQUE `uq_interface_i18n_key_live`). */
export async function interfaceIdsWithKey(i18nKey: string, q: Queryable = pool): Promise<{ id: number; deleted: boolean }[]> {
  const [rows] = await q.query<any[]>(`SELECT id, deleted FROM ${central()}.tb_interface WHERE i18n_key = ? ORDER BY id`, [i18nKey])
  return (rows as any[]).map(r => ({ id: Number(r.id), deleted: String(r.deleted).toUpperCase() !== 'N' }))
}

/** A interface tem configuração ou campo VIVO no catálogo? (a chave fica presa — D-PV42; o par, pela D-AU29, não) */
export async function interfaceHasConfigOrField(id: number, q: Queryable = pool): Promise<boolean> {
  const C = central()
  const [rows] = await q.query<any[]>(
    `SELECT (EXISTS (SELECT 1 FROM ${C}.tb_interface_has_config cf WHERE cf.tb_interface_id = ? AND cf.deleted = 'N')
          OR EXISTS (SELECT 1 FROM ${C}.tb_interface_has_field  f WHERE f.tb_interface_id = ? AND f.deleted = 'N')) AS hasConfigOrField`,
    [id, id]
  )
  return Number((rows as any[])[0]?.hasConfigOrField ?? 0) === 1
}

// ── serviço ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

export async function fetchInterfaceSearchCriteria(): Promise<PublicSearchCriterion[]> {
  return publicCriteria(INTERFACE_SEARCH_CRITERIA)
}

export async function fetchInterface(id: number, q: Queryable = pool): Promise<InterfaceRow> {
  const row = await getInterface(id, q)
  if (!row) throw new HttpError(404, `Interface ${id} não encontrada`, undefined, ErrorCodes.NOT_FOUND)
  return row
}

/** Criar: a marca é obrigatória também no TIPO (auth-api:AUTH.E4.P1) — nenhum caminho chega ao INSERT sem ela. */
export async function createInterface(input: InterfaceInput & { vendorOnly: 'S' | 'N' }, privilegeIds: number[]): Promise<{ id: number }> {
  const decl = registryDeclaration()
  const id = await retryOnDeadlock(() => withAccessWrite(async conn => {
    await assertCatalogKept(conn, null, input, privilegeIds, null, decl)
    let newId: number
    try { newId = await insertInterface(conn, input) } catch (err) { throw keyRaceToHttp(err, input.i18nKey) }
    if (privilegeIds.length > 0) await syncInterfacePrivileges(conn, newId, privilegeIds)
    return newId
  }))
  return { id }
}

export async function editInterface(id: number, input: InterfaceInput, privilegeIds: number[]): Promise<void> {
  const decl = registryDeclaration()
  await retryOnDeadlock(() => withAccessWrite(async conn => {
    const before = await fetchInterface(id, conn)
    await assertCatalogKept(conn, before, input, privilegeIds, id, decl)
    try { await updateInterface(conn, id, input) } catch (err) { throw keyRaceToHttp(err, input.i18nKey) }
    await syncInterfacePrivileges(conn, id, privilegeIds)
  }))
}

export async function removeInterface(id: number): Promise<void> {
  const decl = registryDeclaration()
  await withAccessWrite(async conn => {
    const before = await fetchInterface(id, conn)
    assertNoCatalogViolation(interfaceCatalogViolations(await catalogStateOf(before, conn), null, decl))
    await deleteInterface(conn, id)
  })
}

function keyRaceToHttp(err: unknown, key: string | null | undefined): unknown {
  if (catalogUniqueViolated(err) !== 'interface-key') return err
  const message = `Já existe outra interface viva com a chave "${key ?? ''}" — a chave tem de ser única (gravada por outra operação agora)`
  return new HttpError(409, message, [{ field: 'i18nKey', message }], ErrorCodes.INTERFACE_KEY_IN_USE)
}

async function catalogStateOf(row: InterfaceRow, q: Queryable): Promise<InterfaceCatalogState & { id: number }> {
  return { ...row, configurable: await interfaceHasConfigOrField(row.id, q) }
}

/** D-PV15 + D-PV42 + D-PV63/A-PV28 (a guarda, a chave repetida viva e a da excluída), com a declaração dada. */
async function assertCatalogKept(
  q: Queryable, before: InterfaceRow | null, input: InterfaceInput, privilegeIds: number[], selfId: number | null, decl: RegistryDeclaration,
): Promise<void> {
  const beforeState = before ? await catalogStateOf(before, q) : null
  const keyChanged = !before || (before.i18nKey ?? '') !== (input.i18nKey ?? '')
  const violations: CatalogViolation[] = interfaceCatalogViolations(beforeState, {
    i18nKey: input.i18nKey, kind: input.kind, groupDefault: input.groupDefault, privilegeIds,
    // a marca nova; ausente na alteração = a de antes (o UPDATE não a muda)
    vendorOnly: input.vendorOnly ?? before?.vendorOnly ?? null,
    configurable: beforeState?.configurable ?? false,
  }, decl)
  if (input.i18nKey && keyChanged) {
    const others = (await interfaceIdsWithKey(input.i18nKey, q)).filter(other => other.id !== selfId)
    const live = others.filter(o => !o.deleted).map(o => o.id)
    const retired = others.filter(o => o.deleted).map(o => o.id)
    if (live.length) {
      violations.push({
        code: 'INTERFACE_KEY_IN_USE', field: 'i18nKey',
        message: `Já existe outra interface viva com a chave "${input.i18nKey}" (id ${live.join(', ')}) — a chave tem de ser única`,
      })
    } else if (retired.length) {
      violations.push({
        code: 'INTERFACE_KEY_RETIRED', field: 'i18nKey',
        message: `A chave "${input.i18nKey}" é da interface EXCLUÍDA (id ${retired.join(', ')}) — a tela não a revive nem a reaproveita; `
          + 'a volta de uma interface excluída é por entrega (A-PV28)',
      })
    }
  }
  assertNoCatalogViolation(violations)
}

// ── rotas ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

const router = Router()

router.get('/', async (req: Request, res: Response) => {
  try {
    const query = await parseListQuery(req, 'interfaces', INTERFACE_SEARCH_CRITERIA)
    res.json(pagedEnvelope(query, await listInterfaces(query)))
  } catch (err) { handleError(res, err, 'interfaces GET') }
})

router.get('/search-criteria', async (_req: Request, res: Response) => {
  try { res.json({ ok: true, data: await fetchInterfaceSearchCriteria() }) } catch (err) { handleError(res, err, 'interfaces/search-criteria GET') }
})

router.get('/:id', async (req: Request, res: Response) => {
  const id = parseId(req, res)
  if (id === null) return
  try { res.json({ ok: true, data: await fetchInterface(id) }) } catch (err) { handleError(res, err, 'interfaces/:id GET') }
})

router.post('/', async (req: Request, res: Response) => {
  const body = parseBody(interfaceCreateDto, req, res)
  if (body === null) return
  try {
    await assertClientRequired(req.institution!, 'interfaces', body)
    const { privilegeIds, ...input } = body
    const result = await createInterface(input, privilegeIds ?? [])
    logger.info('Interface criada', result)
    res.status(201).json({ ok: true, data: result })
  } catch (err) { handleError(res, err, 'interfaces POST') }
})

router.put('/:id', async (req: Request, res: Response) => {
  const id = parseId(req, res)
  if (id === null) return
  const body = parseBody(interfaceDto, req, res)
  if (body === null) return
  try {
    await assertClientRequired(req.institution!, 'interfaces', body)
    const { privilegeIds, ...input } = body
    await editInterface(id, input, privilegeIds ?? [])
    res.json({ ok: true })
  } catch (err) { handleError(res, err, 'interfaces/:id PUT') }
})

router.delete('/:id', async (req: Request, res: Response) => {
  const id = parseId(req, res)
  if (id === null) return
  try {
    await removeInterface(id)
    res.json({ ok: true })
  } catch (err) { handleError(res, err, 'interfaces/:id DELETE') }
})

export default router
