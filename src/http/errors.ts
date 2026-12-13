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
  // auth-api:AUTH.E2.P4 — os escritores de acesso
  ACCESS_WRITE_CUTOVER_PENDING: 'ACCESS_WRITE_CUTOVER_PENDING',
  REGISTRY_DECLARATION_MISSING: 'REGISTRY_DECLARATION_MISSING',
  REQUIRED_FIELDS:            'REQUIRED_FIELDS',
  INVALID_ID:                 'INVALID_ID',
  NOT_FOUND:                  'NOT_FOUND',
  SEARCH_CRITERIA_INVALID:    'SEARCH_CRITERIA_INVALID',
  SEARCH_CRITERION_INVALID:   'SEARCH_CRITERION_INVALID',
  SETES_INTERFACES_SUPER_ONLY: 'SETES_INTERFACES_SUPER_ONLY',
  INTERFACE_NOT_SELLABLE:     'INTERFACE_NOT_SELLABLE',
  INTERFACE_STRUCTURAL_LOCKED: 'INTERFACE_STRUCTURAL_LOCKED',
  USER_ALREADY_LINKED:        'USER_ALREADY_LINKED',
  INVITE_NOT_PENDING:         'INVITE_NOT_PENDING',
  INVITE_PENDING:             'INVITE_PENDING',
  INVITE_PROFILE_USER_ONLY:   'INVITE_PROFILE_USER_ONLY',
  USER_MANAGED_BY_SUPER:      'USER_MANAGED_BY_SUPER',
  PASSWORD_OWNER_ONLY:        'PASSWORD_OWNER_ONLY',
  LOGIN_EMAIL_IMMUTABLE:      'LOGIN_EMAIL_IMMUTABLE',
  ACTOR_REQUIRED:             'ACTOR_REQUIRED',
  PRIVILEGE_ADMIN_PROFILE:    'PRIVILEGE_ADMIN_PROFILE',
  SUPER_DELEGATION_SUPER_ONLY: 'SUPER_DELEGATION_SUPER_ONLY',
  // a guarda do catálogo (origem `setes-api src/shared/errors/error-codes.ts:204-210` @ aa94dc0)
  CATALOG_PAIR_IN_USE:        'CATALOG_PAIR_IN_USE',
  INTERFACE_KEY_IN_USE:       'INTERFACE_KEY_IN_USE',
  PRIVILEGE_IN_USE:           'PRIVILEGE_IN_USE',
  INTERFACE_KEY_RETIRED:      'INTERFACE_KEY_RETIRED',
  PRIVILEGE_NAME_TAKEN:       'PRIVILEGE_NAME_TAKEN',
  PRIVILEGE_NAME_RETIRED:     'PRIVILEGE_NAME_RETIRED',
} as const
