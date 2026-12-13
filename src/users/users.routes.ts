// As rotas de Usuário da auth-api (auth-api:AUTH.E2.P4, mudança 9) — `/v1/users`, atrás do `adminGuard` (como o setes-api monta `/users`).
// Origem: `setes-api src/modules/users/users.routes.ts`, `users.controller.ts` e `users.dto.ts` @ `aa94dc0`. CÓPIA GÊMEA DE TRANSIÇÃO —
// morre no setes-api na janela (`setes-api:AUTH.E7.P2`). Diferenças: o POST é o `admitUser` (duas formas de corpo — ficha §4); o PUT leva
// só o "ativo" do vínculo e a 1ª senha; as rotas de privilégios (`/:id/privileges…`) são da concessão (mudança 10, `src/user-privilege/`).
import { Router, Request, Response } from 'express'
import { z } from 'zod'
import { handleError, parseBody, parseId, parseOptionalQueryId } from '../http/controller-utils'
import { isSuper } from '../http/guards'
import { parseListQuery, pagedEnvelope } from '../list'
import { assertClientRequired } from '../field-config'
import { logger } from '../log'
import { newPasswordSchema, refinePassword } from '../credential/password-policy'
import { USER_KINDS } from './users.repository'
import { fetchUserPrivileges, saveUserPrivileges } from '../user-privilege/user-privilege'
import {
  UserScope, fetchUsers, fetchUser, admitByEmail, admitActor, editUser, fetchInstitutionLinks, saveInstitutionLinks,
  userSearchCriteriaFor, fetchUserSearchCriteria, fetchInstitutionLookup, withdrawUserInvite,
} from './users.service'

const email = z.string().min(1).max(100).email('E-mail inválido')
const institutionId = z.number().int().positive().nullable().optional()
const kind = z.enum(USER_KINDS).nullable().optional()

/** 1ª chamada: o e-mail (convite, ou 409 ACTOR_REQUIRED). `onboarding` = o 1º admin do estabelecimento novo (D-UC22, só o Super). */
export const admitByEmailDto = z.object({ email, institutionId, kind, onboarding: z.boolean().optional() }).strict()
/** 2ª chamada: o ator criado pelo setes-api + a senha inicial (D-EA5/D-EA16). */
export const admitActorDto = z.object({
  userId: z.number().int().positive(), email, password: newPasswordSchema, institutionId, kind,
}).strict().superRefine(refinePassword('password', 'email'))
/** PUT: o "ativo" do vínculo (alvo: o JWT, ou `institutionId` do super) e a 1ª senha (com o e-mail de login do cadastro). */
export const userUpdateDto = z.object({
  active: z.enum(['S', 'N']).optional(), institutionId, password: newPasswordSchema.nullable().optional(), email: email.nullable().optional(),
}).superRefine(refinePassword('password', 'email'))
export const userInviteWithdrawDto = z.object({ institutionId })
/** PUT /:id/privileges/:interfaceId — a concessão de UMA interface (a lista inteira); o alvo: `institutionId` (super) ou o JWT. */
export const userPrivilegesDto = z.object({ institutionId, privilegeIds: z.array(z.number().int().positive()) })
export const userInstitutionsDto = z.object({
  links: z.array(z.object({ institutionId: z.number().int().positive(), kind: z.enum(USER_KINDS) })),
})

function scopeOf(req: Request): UserScope {
  const s = req.institution!
  return { isSuper: isSuper(s), institutionId: s.institutionId, schemaName: s.schemaName, userId: s.userId }
}

const router = Router()

router.get('/', async (req, res) => {
  try {
    const focus = parseOptionalQueryId(req, 'institutionId')
    const query = await parseListQuery(req, 'users', userSearchCriteriaFor(scopeOf(req), focus))
    res.json(pagedEnvelope(query, await fetchUsers(scopeOf(req), query, focus)))
  } catch (err) { handleError(res, err, 'users GET') }
})

router.get('/search-criteria', async (req, res) => {
  try { res.json({ ok: true, data: await fetchUserSearchCriteria(scopeOf(req), parseOptionalQueryId(req, 'institutionId')) }) }
  catch (err) { handleError(res, err, 'users/search-criteria GET') }
})

router.get('/institution-lookup', async (req, res) => {
  try { res.json({ ok: true, data: await fetchInstitutionLookup(scopeOf(req), String(req.query.filter ?? '').trim()) }) }
  catch (err) { handleError(res, err, 'users/institution-lookup GET') }
})

router.get('/:id/institutions', async (req, res) => {
  const id = parseId(req, res)
  if (id === null) return
  try { res.json({ ok: true, data: await fetchInstitutionLinks(scopeOf(req), id) }) } catch (err) { handleError(res, err, 'users/:id/institutions GET') }
})

router.put('/:id/institutions', async (req, res) => {
  const id = parseId(req, res)
  if (id === null) return
  const body = parseBody(userInstitutionsDto, req, res)
  if (body === null) return
  try {
    await saveInstitutionLinks(scopeOf(req), id, body.links)
    logger.info('Vínculos do usuário atualizados', { userId: id, total: body.links.length, byUserId: req.institution!.userId })
    res.json({ ok: true })
  } catch (err) { handleError(res, err, 'users/:id/institutions PUT') }
})

router.post('/:id/invite/withdraw', async (req, res) => {
  const id = parseId(req, res)
  if (id === null) return
  const body = parseBody(userInviteWithdrawDto, req, res)
  if (body === null) return
  try { await withdrawUserInvite(scopeOf(req), id, body.institutionId ?? null); res.json({ ok: true }) }
  catch (err) { handleError(res, err, 'users/:id/invite/withdraw POST') }
})

router.get('/:id/privileges', async (req, res) => {
  const id = parseId(req, res)
  if (id === null) return
  try { res.json({ ok: true, data: await fetchUserPrivileges(scopeOf(req), id, parseOptionalQueryId(req, 'institutionId')) }) }
  catch (err) { handleError(res, err, 'users/:id/privileges GET') }
})

router.put('/:id/privileges/:interfaceId', async (req, res) => {
  const id = parseId(req, res)
  if (id === null) return
  const raw = String(req.params.interfaceId ?? '')
  const interfaceId = Number(raw)
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(interfaceId) || interfaceId <= 0) {
    res.status(400).json({ error: 'interfaceId inválido', code: 'INVALID_ID', fields: [{ field: 'interfaceId', message: 'Informe um id (inteiro positivo)' }] })
    return
  }
  const body = parseBody(userPrivilegesDto, req, res)
  if (body === null) return
  try {
    await saveUserPrivileges(scopeOf(req), id, interfaceId, body.privilegeIds, body.institutionId ?? null)
    const s = req.institution!
    logger.info('Privilégios do usuário atualizados', {
      userId: id, interfaceId, privilegeIds: body.privilegeIds, byInstitutionId: s.institutionId, byUserId: s.userId, byProfile: s.profile,
    })
    res.json({ ok: true })
  } catch (err) { handleError(res, err, 'users/:id/privileges/:interfaceId PUT') }
})

router.get('/:id', async (req, res) => {
  const id = parseId(req, res)
  if (id === null) return
  try { res.json({ ok: true, data: await fetchUser(scopeOf(req), id, parseOptionalQueryId(req, 'institutionId')) }) }
  catch (err) { handleError(res, err, 'users/:id GET') }
})

/** O `admitUser`: com `userId` no corpo é a 2ª chamada; sem, a 1ª. */
router.post('/', async (req: Request, res: Response) => {
  const second = req.body && typeof req.body === 'object' && 'userId' in req.body
  const body = second ? parseBody(admitActorDto, req, res) : parseBody(admitByEmailDto, req, res)
  if (body === null) return
  try {
    await assertClientRequired(req.institution!, 'users', body)
    const result = second ? await admitActor(scopeOf(req), body as z.infer<typeof admitActorDto>)
      : await admitByEmail(scopeOf(req), body as z.infer<typeof admitByEmailDto>)
    logger.info('Usuário admitido', { ...result, byUserId: req.institution!.userId })
    res.status(result.outcome === 'admitted' ? 201 : 200).json({ ok: true, data: result })
  } catch (err) { handleError(res, err, 'users POST') }
})

router.put('/:id', async (req, res) => {
  const id = parseId(req, res)
  if (id === null) return
  const body = parseBody(userUpdateDto, req, res)
  if (body === null) return
  try {
    await assertClientRequired(req.institution!, 'users', body)
    await editUser(scopeOf(req), id, body)
    res.json({ ok: true })
  } catch (err) { handleError(res, err, 'users/:id PUT') }
})

export default router
