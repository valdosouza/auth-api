// `GET /v1/access` (auth-api:AUTH.E2.P5, mudança 4): atrás do `authMiddleware` — a sessão viva dá o perfil (D-AU3).
import { Router } from 'express'
import { handleError } from '../http/controller-utils'
import { ErrorCodes } from '../http/errors'
import { accessVerdict } from './verdict'

const router = Router()

router.get('/', async (req, res) => {
  const s = req.institution
  if (!s) { res.status(401).json({ error: 'Não autenticado', code: ErrorCodes.UNAUTHORIZED }); return }
  try {
    res.set('Cache-Control', 'no-store')                            // D-AU8: lido vivo, nunca guardado
    res.json(await accessVerdict(s))
  } catch (err) { handleError(res, err, 'GET /v1/access') }
})

export default router
