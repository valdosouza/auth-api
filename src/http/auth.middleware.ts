// Origem: `setes-api/src/gateway/auth.middleware.ts`.
// CÓPIA GÊMEA DE TRANSIÇÃO — morre no setes-api na janela (AUTH.E2.P7.T4).
// Diferenças de adaptação: o token da auth-api não leva `role` (D-AU3) — `req.institution` leva a identidade + o PERFIL VIVO; sem o
// `runAsActor` do setes-api (o autor da requisição para o alarme da voz do fisco não existe aqui).
import { Request, Response, NextFunction } from 'express'
import { verifyFinalTokenWithIat } from '../token/product-token'
import { HttpError, ErrorCodes } from './errors'
import { liveSession, LiveSession, SESSION_REVOKED_MESSAGE } from '../access/session'

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** A sessão viva do token FINAL (identidade + perfil vivo) — só nas rotas atrás do `authMiddleware`. */
      institution?: LiveSession
      /** O `iat`/`exp` do token final apresentado — a troca de estabelecimento os HERDA (re-gate adversarial do P3). */
      tokenTimes?: { iat: number; exp: number }
    }
  }
}

/**
 * Autenticação das rotas logadas da auth-api (`/v1/switch-institution`, `/v1/my-password*`) pelo token FINAL — RS256 com `kid`; o token de
 * SELEÇÃO é recusado (`product-token`). Depois da assinatura, a SESSÃO VIVA (`vw_user_link` com o `iat` — D-UC9/D-EA7): vínculo, credencial
 * e estabelecimento ativos e a senha definida até o `iat`; senão 401 SESSION_REVOKED. Banco fora = 503 SESSION_UNAVAILABLE.
 */
export async function authMiddleware(req: Request, res: Response, next: NextFunction) {
  try {
    const header = req.headers.authorization
    if (!header?.startsWith('Bearer ')) throw new HttpError(401, 'Token ausente', undefined, ErrorCodes.UNAUTHORIZED)

    const token = verifyFinalTokenWithIat(header.slice(7).trim())
    const session = await liveSession(token.identity, token.iat)   // D-EA7: o iat derruba o token anterior à troca de senha
    if (!session) throw new HttpError(401, SESSION_REVOKED_MESSAGE, undefined, ErrorCodes.SESSION_REVOKED)

    req.institution = session
    req.tokenTimes = { iat: token.iat, exp: token.exp }
    next()
  } catch (err) {
    // envelope do Framework de Mensagens ({ error, code }) — o app recebe UnauthorizedFailure com o código
    if (err instanceof HttpError) {
      res.status(err.statusCode).json({ error: err.message, code: err.code ?? ErrorCodes.UNAUTHORIZED })
    } else {
      res.status(401).json({ error: 'Token inválido ou expirado', code: ErrorCodes.UNAUTHORIZED })
    }
  }
}
