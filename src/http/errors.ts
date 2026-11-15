/**
 * Erro HTTP da auth-api — o MESMO envelope do setes-api (`{ error, code?, fields? }`), porque o app troca só a URL na janela (D-AU7,
 * `setes-app:AUTH.E3.P1`): o contrato das respostas do login é o de hoje. Os códigos são os que as rotas de login/senha do setes-api já usam.
 */
export interface FieldError { field: string; message: string }

export class HttpError extends Error {
  constructor(public statusCode: number, message: string, public fields?: FieldError[], public code?: string) {
    super(message)
    this.name = 'HttpError'
  }
  ref?: string
}

export const ErrorCodes = {
  INTERNAL:                   'INTERNAL',
  VALIDATION_FAILED:          'VALIDATION_FAILED',
  UNAUTHORIZED:               'UNAUTHORIZED',
  FORBIDDEN:                  'FORBIDDEN',
  SESSION_REVOKED:            'SESSION_REVOKED',
  SESSION_UNAVAILABLE:        'SESSION_UNAVAILABLE',
  PASSWORD_POLICY:            'PASSWORD_POLICY',
  PASSWORD_SAME_AS_CURRENT:   'PASSWORD_SAME_AS_CURRENT',
  MY_PASSWORD_REFUSED:        'MY_PASSWORD_REFUSED',
  MY_PASSWORD_CODE_INVALID:   'MY_PASSWORD_CODE_INVALID',
  MY_PASSWORD_CODE_CAPPED:    'MY_PASSWORD_CODE_CAPPED',
  CONFLICT_RETRY:             'CONFLICT_RETRY',
  // o handler global do express do setes-api (`app.ts`) — mesmos códigos (AUTH.E2.P3)
  RESOURCE_BUSY:              'RESOURCE_BUSY',
  INVALID_JSON:               'INVALID_JSON',
  PAYLOAD_TOO_LARGE:          'PAYLOAD_TOO_LARGE',
} as const
