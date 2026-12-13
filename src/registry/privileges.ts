// Origem: `setes-api src/modules/privileges/{privileges.dto,privileges.interface,privileges.repository,privileges.service,
// privileges.controller,privileges.routes}.ts` @ `aa94dc0`. CÓPIA GÊMEA DE TRANSIÇÃO — morre no setes-api na janela (`setes-api:AUTH.E7.P2`).
// Diferenças da cópia (auth-api:AUTH.E2.P4, mudança 6):
//   - toda escrita passa por `withAccessWrite` (o fato da janela como 1º comando); a conferência do nome e a gravação na MESMA transação;
//   - a guarda recebe a DECLARAÇÃO (`registryDeclaration()` — sem ela, 503); o central pelo nome validado (`central()`);
//   - as rotas sob `/v1/privileges`, atrás do `authMiddleware` + `superGuard` (o perfil vivo da sessão).
import { Router, Request, Response } from 'express'
import { z } from 'zod'
import pool, { Queryable } from '../db/connection'
import { central } from '../db/central'
import { HttpError, ErrorCodes } from '../http/errors'
import { handleError, parseBody, parseId } from '../http/controller-utils'
import { ListQuery, PagedRows, SearchCriterion, PublicSearchCriterion, escapeLike, publicCriteria, parseListQuery, pagedEnvelope } from '../list'
import { assertClientRequired } from '../field-config'
import { withAccessWrite } from '../access-write/with-access-write'
import { privilegeCatalogViolations, assertNoCatalogViolation, CatalogViolation } from './registry-guard'
import { catalogUniqueViolated, retryOnDeadlock } from './catalog-unique'
import { registryDeclaration } from './declaration'
import { insertPrivilege, updatePrivilege, deletePrivilege } from './registry.repository'
import { logger } from '../log'

export const privilegeDto = z.object({
  description: z.string().min(1).max(100),
})

export interface PrivilegeRow { id: number; description: string | null }

export const PRIVILEGE_SEARCH_CRITERIA: readonly SearchCriterion[] = [
  { key: 'description', kind: 'text', labelKey: 'search.privileges.description', expr: 'description' },
]

// ── repositório ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

export async function listPrivileges(query: ListQuery, q: Queryable = pool): Promise<PagedRows<PrivilegeRow>> {
  const like = query.filter ? `%${escapeLike(query.filter)}%` : null
  const where =
    `FROM ${central()}.tb_privilege
     WHERE deleted = 'N'
       AND (? IS NULL OR description LIKE ?)${query.criteria.sql}`
  const params = [like, like, ...query.criteria.params]
  const [rows] = await q.query<any[]>(`SELECT id, description ${where} ORDER BY id LIMIT ? OFFSET ?`, [...params, query.pageSize, query.offset])
  const [count] = await q.query<any[]>(`SELECT COUNT(*) AS total ${where}`, params)
  return { rows: rows as PrivilegeRow[], total: Number((count as any[])[0].total) }
}

export async function getPrivilege(id: number, q: Queryable = pool): Promise<PrivilegeRow | null> {
  const [rows] = await q.query<any[]>(`SELECT id, description FROM ${central()}.tb_privilege WHERE id = ? AND deleted = 'N'`, [id])
  return (rows as any[])[0] ?? null
}

/** Os privilégios — VIVOS E EXCLUÍDOS — com este nome, na colação da coluna (a do UNIQUE `uq_privilege_description`). */
export async function privilegeIdsWithName(description: string, q: Queryable = pool): Promise<{ id: number; deleted: boolean }[]> {
  const [rows] = await q.query<any[]>(`SELECT id, deleted FROM ${central()}.tb_privilege WHERE description = ? ORDER BY id`, [description])
  return (rows as any[]).map(r => ({ id: Number(r.id), deleted: String(r.deleted).toUpperCase() !== 'N' }))
}

// ── serviço ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

export async function fetchPrivilegeSearchCriteria(): Promise<PublicSearchCriterion[]> {
  return publicCriteria(PRIVILEGE_SEARCH_CRITERIA)
}

export async function fetchPrivilege(id: number, q: Queryable = pool): Promise<PrivilegeRow> {
  const row = await getPrivilege(id, q)
  if (!row) throw new HttpError(404, `Privilégio ${id} não encontrado`, undefined, ErrorCodes.NOT_FOUND)
  return row
}

export async function createPrivilege(description: string): Promise<{ id: number }> {
  const decl = registryDeclaration()
  assertNoCatalogViolation(privilegeCatalogViolations(null, description, decl))   // D-PV15: nome consumido não se repete
  return retryOnDeadlock(() => withAccessWrite(async conn => {
    await assertNameFree(conn, null, description)                                  // D-PV63: nem nome de outra linha, viva ou excluída
    try { return { id: await insertPrivilege(conn, description) } } catch (err) { throw nameRaceToHttp(err, description) }
  }))
}

export async function editPrivilege(id: number, description: string): Promise<void> {
  const decl = registryDeclaration()
  await retryOnDeadlock(() => withAccessWrite(async conn => {
    await fetchPrivilege(id, conn)
    assertNoCatalogViolation(privilegeCatalogViolations(id, description, decl))   // D-PV15: o app compara pelo NOME
    await assertNameFree(conn, id, description)
    try { await updatePrivilege(conn, id, description) } catch (err) { throw nameRaceToHttp(err, description) }
  }))
}

export async function removePrivilege(id: number): Promise<void> {
  const decl = registryDeclaration()
  await withAccessWrite(async conn => {
    await fetchPrivilege(id, conn)
    assertNoCatalogViolation(privilegeCatalogViolations(id, null, decl))         // D-PV15: privilégio consumido não sai
    await deletePrivilege(conn, id)
  })
}

/** D-PV63/A-PV28: o nome do verbo é ÚNICO em TODAS as linhas; a tela nunca revive o excluído. */
async function assertNameFree(q: Queryable, selfId: number | null, description: string): Promise<void> {
  const others = (await privilegeIdsWithName(description, q)).filter(o => o.id !== selfId)
  const live = others.filter(o => !o.deleted).map(o => o.id)
  const retired = others.filter(o => o.deleted).map(o => o.id)
  const violations: CatalogViolation[] = []
  if (live.length) {
    violations.push({
      code: 'PRIVILEGE_NAME_TAKEN', field: 'description',
      message: `Já existe o privilégio "${description}" (id ${live.join(', ')}) — o nome do verbo é único (sem distinção de maiúsculas)`,
    })
  } else if (retired.length) {
    violations.push({
      code: 'PRIVILEGE_NAME_RETIRED', field: 'description',
      message: `"${description}" é o nome do privilégio EXCLUÍDO (id ${retired.join(', ')}) — a tela não o revive nem cria outro com o `
        + 'mesmo nome; a volta de um verbo excluído é por entrega (A-PV28)',
    })
  }
  assertNoCatalogViolation(violations)
}

/** A CORRIDA: o 1062 do UNIQUE do nome vira o 409 do nome repetido, nunca 500. */
function nameRaceToHttp(err: unknown, description: string): unknown {
  if (catalogUniqueViolated(err) !== 'privilege-name') return err
  const message = `Já existe o privilégio "${description}" — o nome do verbo é único (gravado por outra operação agora)`
  return new HttpError(409, message, [{ field: 'description', message }], ErrorCodes.PRIVILEGE_NAME_TAKEN)
}

// ── rotas ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

const router = Router()

router.get('/', async (req: Request, res: Response) => {
  try {
    const query = await parseListQuery(req, 'privileges', PRIVILEGE_SEARCH_CRITERIA)
    res.json(pagedEnvelope(query, await listPrivileges(query)))
  } catch (err) { handleError(res, err, 'privileges GET') }
})

router.get('/search-criteria', async (_req: Request, res: Response) => {
  try { res.json({ ok: true, data: await fetchPrivilegeSearchCriteria() }) } catch (err) { handleError(res, err, 'privileges/search-criteria GET') }
})

router.get('/:id', async (req: Request, res: Response) => {
  const id = parseId(req, res)
  if (id === null) return
  try { res.json({ ok: true, data: await fetchPrivilege(id) }) } catch (err) { handleError(res, err, 'privileges/:id GET') }
})

router.post('/', async (req: Request, res: Response) => {
  const body = parseBody(privilegeDto, req, res)
  if (body === null) return
  try {
    await assertClientRequired(req.institution!, 'privileges', body)
    const result = await createPrivilege(body.description)
    logger.info('Privilégio criado', result)
    res.status(201).json({ ok: true, data: result })
  } catch (err) { handleError(res, err, 'privileges POST') }
})

router.put('/:id', async (req: Request, res: Response) => {
  const id = parseId(req, res)
  if (id === null) return
  const body = parseBody(privilegeDto, req, res)
  if (body === null) return
  try {
    await assertClientRequired(req.institution!, 'privileges', body)
    await editPrivilege(id, body.description)
    res.json({ ok: true })
  } catch (err) { handleError(res, err, 'privileges/:id PUT') }
})

router.delete('/:id', async (req: Request, res: Response) => {
  const id = parseId(req, res)
  if (id === null) return
  try {
    await removePrivilege(id)
    res.json({ ok: true })
  } catch (err) { handleError(res, err, 'privileges/:id DELETE') }
})

export default router
