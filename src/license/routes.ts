// As rotas da LICENÇA (auth-api:AUTH.E2.P4, mudança 8) — espelho das do setes-api sob /v1:
//   a porta do Super  — `setes-api src/modules/admin/admin.routes.ts:92` GET `/institutions/:id/interfaces` e `:143` PUT
//                       `/institutions/:id/interfaces/:interfaceId` (montadas atrás do `superGuard`), mais a rota do onboarding
//                       `POST /institutions/:id/structural-interfaces` (D-TM29: o setes-api a chamava por dentro, no cadastro);
//   a porta delegada — `setes-api src/modules/institution-interfaces/institution-interfaces.routes.ts:36,57,92` (GET `/`, GET `/:id`, PUT
//                       `/:id/interfaces/:interfaceId`), atrás da porta delegada (`delegatedSuperGuard`, D-PV11).
// O GET `/institutions` e o PUT de feature flags do `admin.routes.ts` FICAM no setes-api. CÓPIA GÊMEA DE TRANSIÇÃO — morre no setes-api na
// janela (`setes-api:AUTH.E7.P2`). Diferença: o erro sai pelo `handleError` da casa (com `code` e `fields`) nas duas portas.
import { Router, Request, Response } from 'express'
import { z } from 'zod'
import { handleError, parseBody, parseId } from '../http/controller-utils'
import { isSuper } from '../http/guards'
import { parseListQuery, pagedEnvelope } from '../list'
import { logger } from '../log'
import {
  getInstitutionInterfaces, setInstitutionInterface, grantStructuralInterfaces, fetchClients, fetchGrants, saveClientGrant, DelegatedScope,
} from './license'

const linkDto = z.object({ linked: z.boolean() })

function parsePositiveParam(req: Request, res: Response, name: string): number | null {
  const raw = String(req.params[name] ?? '')
  const id = Number(raw)
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(id) || id <= 0) {
    res.status(400).json({ error: `${name} inválido`, code: 'INVALID_ID', fields: [{ field: name, message: 'Informe um id (inteiro positivo)' }] })
    return null
  }
  return id
}

function trail(req: Request, door: string, targetInstitutionId: number, interfaceId: number, linked: boolean): void {
  const s = req.institution!
  logger.info('Interface do estabelecimento alterada', {
    door, targetInstitutionId, interfaceId, linked, byInstitutionId: s.institutionId, byUserId: s.userId, byProfile: s.profile,
  })
}

/** A porta do Super: `/v1/institutions` (atrás do `superGuard`). */
export const institutionsRouter = Router()

institutionsRouter.get('/:id/interfaces', async (req: Request, res: Response) => {
  const institutionId = parsePositiveParam(req, res, 'id')
  if (institutionId === null) return
  try { res.json({ ok: true, data: await getInstitutionInterfaces(institutionId) }) } catch (err) { handleError(res, err, 'institutions/:id/interfaces GET') }
})

institutionsRouter.put('/:id/interfaces/:interfaceId', async (req: Request, res: Response) => {
  const institutionId = parsePositiveParam(req, res, 'id')
  if (institutionId === null) return
  const interfaceId = parsePositiveParam(req, res, 'interfaceId')
  if (interfaceId === null) return
  const body = parseBody(linkDto, req, res)
  if (body === null) return
  try {
    const change = await setInstitutionInterface(institutionId, interfaceId, body.linked)
    if (change.changed) trail(req, 'admin', institutionId, interfaceId, change.linked)
    res.json({ ok: true, data: change })
  } catch (err) { handleError(res, err, 'institutions/:id/interfaces/:interfaceId PUT') }
})

institutionsRouter.post('/:id/structural-interfaces', async (req: Request, res: Response) => {
  const institutionId = parsePositiveParam(req, res, 'id')
  if (institutionId === null) return
  try {
    const out = await grantStructuralInterfaces(institutionId)
    if (out.created > 0) logger.info('Estruturais concedidas', { targetInstitutionId: institutionId, ...out, byUserId: req.institution!.userId })
    res.json({ ok: true, data: out })
  } catch (err) { handleError(res, err, 'institutions/:id/structural-interfaces POST') }
})

/** A porta delegada: `/v1/institution-interfaces` (atrás do `delegatedSuperGuard('institution-interfaces')`). */
export const institutionInterfacesRouter = Router()

const scopeOf = (req: Request): DelegatedScope => ({ isSuper: isSuper(req.institution), userId: req.institution!.userId })

institutionInterfacesRouter.get('/', async (req: Request, res: Response) => {
  try {
    const query = await parseListQuery(req, 'institution-interfaces')
    res.json(pagedEnvelope(query, await fetchClients(query, scopeOf(req))))
  } catch (err) { handleError(res, err, 'institution-interfaces GET') }
})

institutionInterfacesRouter.get('/:id', async (req: Request, res: Response) => {
  const id = parseId(req, res)
  if (id === null) return
  try { res.json({ ok: true, data: await fetchGrants(id, scopeOf(req)) }) } catch (err) { handleError(res, err, 'institution-interfaces/:id GET') }
})

institutionInterfacesRouter.put('/:id/interfaces/:interfaceId', async (req: Request, res: Response) => {
  const id = parseId(req, res)
  if (id === null) return
  const interfaceId = parsePositiveParam(req, res, 'interfaceId')
  if (interfaceId === null) return
  const body = parseBody(linkDto, req, res)
  if (body === null) return
  try {
    const change = await saveClientGrant(id, interfaceId, body.linked, scopeOf(req))
    if (change.changed) trail(req, 'institution-interfaces', id, interfaceId, change.linked)
    res.json({ ok: true, data: change })
  } catch (err) { handleError(res, err, 'institution-interfaces/:id/interfaces/:interfaceId PUT') }
})
