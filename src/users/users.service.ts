// A regra do cadastro de Usuário na auth-api — o VÍNCULO, o CONVITE e a CREDENCIAL (auth-api:AUTH.E2.P4, mudança 9).
// Origem: `setes-api src/modules/users/users.service.ts:36-332` @ `aa94dc0` (escopo, `assertAccountManageable`, critérios, lookup, lista,
// detalhe, `createUser`, `editUser`, `assertInviteRules`, vínculos, retirada do convite) e a D-UC22 de
// `src/modules/institutions/institutions.service.ts:88-92`. CÓPIA GÊMEA DE TRANSIÇÃO — morre no setes-api na janela (`setes-api:AUTH.E7.P2`).
// Diferenças:
//   - a PESSOA e o ATOR ficam no setes-api: o `createUser` vira o `admitUser` em DUAS chamadas (ficha §4): a 1ª `{email, institutionId,
//     kind}` intercepta o e-mail que já é login (convite, D-UC4) ou devolve 409 ACTOR_REQUIRED sem gravar; o setes-api cria o ator e faz a
//     2ª `{userId, institutionId, kind, email, password}` — credencial + vínculo aceito numa transação, só para ator VIRGEM (D-AU33);
//   - o PUT leva só o "ativo" do vínculo e a 1ª senha (A-PV23); o nome e o e-mail da pessoa são do setes-api (A-UC7 fica lá);
//   - toda escrita passa por `withAccessWrite` (o fato da janela); o aviso do convite sai depois do COMMIT.
import { logger } from '../log'
import { HttpError, ErrorCodes } from '../http/errors'
import { withAccessWrite } from '../access-write/with-access-write'
import { retryOnDeadlock } from '../registry/catalog-unique'
import { hashPassword } from '../credential/password'
import { normalizeLoginEmail } from '../credential/login-email'
import { ListQuery, PagedRows, PublicSearchCriterion, SearchCriterion, publicCriteria } from '../list'
import { insertAdminCredential } from '../credential/credential.repository'
import { inviteToInstitution, insertAcceptedLink, setLinkActive, withdrawInvite, setInstitutionLinks, InstitutionLinkInput } from '../link/link.repository'
import { listUserLinks, hasSuperLink, InviteOutcome } from '../link/invite'
import { notifyInvite } from '../link/invite-notice'
import {
  userSearchCriteria, listUsers, listInstitutionLookup, getUser, userExists, findLoginEmailOwner, hasCredentialRow, loginMailingEmail,
  countAllLinks, listInstitutionLinks, findInstitutionSchema, UserListRow, UserRow, InstitutionLookupRow, UserInstitutionGrant,
} from './users.repository'

export interface UserScope { isSuper: boolean; institutionId: number; schemaName: string; userId: number }

/** Escopo do não-super: sempre a própria institution. */
function scopeInstitution(scope: UserScope, requested: number | null): number | null {
  return scope.isSuper ? requested : scope.institutionId
}

async function linkedAny(userId: number, institutionId: number): Promise<boolean> {
  return (await listUserLinks(userId)).some(l => l.institutionId === institutionId && !l.deleted)
}

async function assertInScope(scope: UserScope, userId: number): Promise<void> {
  if (scope.isSuper) return
  if (!(await linkedAny(userId, scope.institutionId))) throw new HttpError(404, 'Usuário não encontrado', undefined, ErrorCodes.NOT_FOUND)
}

/** D-PV12/D-PV19: o admin mexe na conta de todos do próprio estabelecimento, MENOS a do super (vivo ou adormecido). */
async function assertAccountManageable(scope: UserScope, userId: number): Promise<void> {
  if (scope.isSuper) return
  const links = await listUserLinks(userId)
  if (!links.some(l => !l.deleted && l.institutionId === scope.institutionId)) {
    throw new HttpError(404, 'Usuário não encontrado', undefined, ErrorCodes.NOT_FOUND)
  }
  if (links.some(l => l.kind === 'super')) {
    throw new HttpError(403, 'Esta conta tem vínculo de super — só o Super altera', [], ErrorCodes.USER_MANAGED_BY_SUPER)
  }
}

// ── leitura ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** D-BA2/D-BA24: "instituição" só para o Super; `kind` só com vínculo em foco. */
export function userSearchCriteriaFor(scope: UserScope, institutionId: number | null): readonly SearchCriterion[] {
  const focus = scopeInstitution(scope, institutionId)
  return userSearchCriteria().filter(c => !(c.key === 'institution' && !scope.isSuper) && !(c.key === 'kind' && focus === null))
}

export async function fetchUserSearchCriteria(scope: UserScope, institutionId: number | null): Promise<PublicSearchCriterion[]> {
  return publicCriteria(userSearchCriteriaFor(scope, institutionId))
}

export async function fetchInstitutionLookup(scope: UserScope, filter: string): Promise<InstitutionLookupRow[]> {
  if (!scope.isSuper) throw new HttpError(403, 'Pesquisa por instituição é exclusiva do Super', [], ErrorCodes.FORBIDDEN)
  return listInstitutionLookup(filter)
}

export async function fetchUsers(scope: UserScope, query: ListQuery, institutionId: number | null): Promise<PagedRows<UserListRow>> {
  return listUsers(query, scopeInstitution(scope, institutionId))
}

export async function fetchUser(scope: UserScope, id: number, institutionId: number | null = null): Promise<UserRow> {
  await assertInScope(scope, id)
  const user = await getUser(id, scopeInstitution(scope, institutionId))
  if (!user) throw new HttpError(404, 'Usuário não encontrado', undefined, ErrorCodes.NOT_FOUND)
  return user
}

// ── admitUser (POST /v1/users) ───────────────────────────────────────────────────────────────────────────────────────────────────────

export interface AdmitInviteInput { email: string; institutionId?: number | null; kind?: string | null; onboarding?: boolean }
export interface AdmitActorInput { userId: number; email: string; password: string; institutionId?: number | null; kind?: string | null }
export type AdmitResult = { outcome: 'invited'; userId: number; invite: 'pending' } | { outcome: 'admitted'; userId: number }

/** O MESMO e-mail de login: a dobra da casa (`normalizeLoginEmail` — caixa e acentos) sobre o texto sem espaços nas pontas. */
function sameLoginEmail(a: string | null, b: string): boolean {
  return a !== null && normalizeLoginEmail(a.trim()) === normalizeLoginEmail(b.trim())
}

function assertKindAllowed(scope: UserScope, kind: string): void {
  if (!scope.isSuper && kind === 'super') {
    throw new HttpError(400, 'Perfil não permitido', [{ field: 'kind', message: "Perfil 'super' é exclusivo da equipe Setes" }], ErrorCodes.VALIDATION_FAILED)
  }
}

const genericTaken = (field = 'email') => new HttpError(409, 'E-mail já usado como login de outro usuário',
  [{ field, message: 'E-mail já usado como login de outro usuário' }])

/**
 * 1ª chamada (D-UC4 — "o convite é a CRIAÇÃO interceptada"): e-mail que JÁ é login → o vínculo PENDENTE no estabelecimento do escopo
 * (nada da credencial muda — A-UC7); e-mail novo → 409 ACTOR_REQUIRED, nada gravado (o setes-api cria o ator e faz a 2ª chamada).
 */
export async function admitByEmail(scope: UserScope, input: AdmitInviteInput): Promise<AdmitResult> {
  const kind = input.kind ?? 'user'
  assertKindAllowed(scope, kind)
  if (input.onboarding && !scope.isSuper) throw new HttpError(403, 'O onboarding é do Super', [], ErrorCodes.FORBIDDEN)
  const institutionId = scopeInstitution(scope, input.institutionId ?? null)
  const owner = await findLoginEmailOwner(input.email)
  if (owner === null) {
    throw new HttpError(409, 'O e-mail ainda não é login — crie o cadastro da pessoa e admita o ator (2ª chamada)',
      [{ field: 'email', message: 'Sem credencial com este e-mail' }], ErrorCodes.ACTOR_REQUIRED)
  }
  if (institutionId === null) {
    throw new HttpError(409, 'E-mail já usado como login — escolha o estabelecimento para vincular o cadastro existente',
      [{ field: 'email', message: 'E-mail já usado como login' }])
  }
  if (!(await findInstitutionSchema(institutionId))) throw new HttpError(404, 'Estabelecimento não encontrado', undefined, ErrorCodes.NOT_FOUND)
  // D-UC22: conta de SUPER não vira 1º admin de cliente pelo onboarding — o 409 genérico, ANTES de qualquer escrita
  if (input.onboarding && await hasSuperLink(owner)) throw genericTaken('admin.email')
  // D-UC17/D-UC20: o cadastro do cliente não intercepta conta de super — 409 genérico + UMA linha de alarme (sem o e-mail — D-EA21)
  if (!scope.isSuper && await hasSuperLink(owner)) {
    logger.warn('[ALARME CONVITE] cadastro de cliente tentou usar o e-mail de uma conta de super — recusado com 409 (D-UC20)', {
      byUserId: scope.userId, institutionId: scope.institutionId, at: new Date().toISOString(),
    })
    throw genericTaken()
  }
  if (!scope.isSuper && kind !== 'user') {
    throw new HttpError(400, 'Com cadastro já existente o perfil é Usuário',
      [{ field: 'kind', message: 'Só quem cria a credencial escolhe Administrador (A-UC3)' }], ErrorCodes.INVITE_PROFILE_USER_ONLY)
  }
  const outcome: InviteOutcome = await retryOnDeadlock(() => withAccessWrite(async conn =>
    inviteToInstitution(conn, owner, institutionId, kind, scope.userId)))
  if (outcome !== 'already-pending') notifyInvite(owner, institutionId)
  return { outcome: 'invited', userId: owner, invite: 'pending' }
}

/**
 * 2ª chamada: credencial + vínculo ACEITO numa transação (D-UC14), só para ator VIRGEM (D-AU33): vivo, sem credencial, sem NENHUM
 * vínculo (de qualquer estado e `kind`) e com o e-mail do grupo LOGIN do cadastro igual ao da chamada. Senão 404, sem dizer qual
 * condição falhou. A 2ª credencial na corrida → 409 (INSERT puro). O hash é calculado ANTES da transação (D-EA9).
 */
export async function admitActor(scope: UserScope, input: AdmitActorInput): Promise<AdmitResult> {
  const kind = input.kind ?? 'user'
  assertKindAllowed(scope, kind)
  const institutionId = scopeInstitution(scope, input.institutionId ?? null)
  if (institutionId === null) {
    throw new HttpError(400, 'Informe o estabelecimento (institutionId) do vínculo', [{ field: 'institutionId', message: 'Obrigatório para o super' }],
      ErrorCodes.VALIDATION_FAILED)
  }
  if (!input.password) {
    throw new HttpError(400, 'Informe a senha inicial — o e-mail ainda não é login',
      [{ field: 'password', message: 'Obrigatória para criar a credencial' }], ErrorCodes.VALIDATION_FAILED)
  }
  if (!(await findInstitutionSchema(institutionId))) throw new HttpError(404, 'Estabelecimento não encontrado', undefined, ErrorCodes.NOT_FOUND)
  const email = input.email.trim()                 // o que a credencial GRAVA (o e-mail da chamada — ficha §4); a comparação é pela dobra
  const hash = await hashPassword(input.password)
  await retryOnDeadlock(() => withAccessWrite(async conn => {
    const virgin = await userExists(input.userId, conn) && !(await hasCredentialRow(input.userId, conn, true))
      && (await countAllLinks(input.userId, conn, true)) === 0
      && sameLoginEmail(await loginMailingEmail(input.userId, conn), email)
    if (!virgin) throw new HttpError(404, 'Usuário não encontrado', undefined, ErrorCodes.NOT_FOUND)
    await insertAdminCredential(conn, input.userId, email, hash)
    await insertAcceptedLink(conn, input.userId, institutionId, kind, scope.userId)
  }))
  return { outcome: 'admitted', userId: input.userId }
}

// ── PUT /v1/users/:id — o "ativo" do vínculo e a 1ª senha ────────────────────────────────────────────────────────────────────────────

export interface UserUpdateInput { active?: 'S' | 'N'; institutionId?: number | null; password?: string | null; email?: string | null }

export async function editUser(scope: UserScope, id: number, input: UserUpdateInput): Promise<void> {
  const current = await getUser(id)
  if (!current) throw new HttpError(404, 'Usuário não encontrado', undefined, ErrorCodes.NOT_FOUND)
  await assertAccountManageable(scope, id)
  let linkInstitutionId: number | null = null
  if (input.active !== undefined) {
    linkInstitutionId = scopeInstitution(scope, input.institutionId ?? null)
    if (linkInstitutionId === null) {
      throw new HttpError(400, 'Informe o estabelecimento (institutionId) — "ativo" é do vínculo com o estabelecimento',
        [{ field: 'institutionId', message: 'Obrigatório para o super ao mexer no ativo' }], ErrorCodes.VALIDATION_FAILED)
    }
    if (!(await linkedAny(id, linkInstitutionId))) {
      throw new HttpError(400, 'Usuário sem vínculo com este estabelecimento — vincule antes de ativar/inativar',
        [{ field: 'institutionId', message: 'Sem vínculo' }], ErrorCodes.VALIDATION_FAILED)
    }
  }
  const links = await listUserLinks(id)
  // re-gate socrático do P6: o admin cujo vínculo é convite NUNCA aceito recebe INVITE_PENDING antes de qualquer outra regra (A-UC4)
  if (!scope.isSuper) {
    const own = links.find(l => l.institutionId === scope.institutionId && !l.deleted)
    if (own && (own.invite === 'pending' || own.invite === 'withdrawn')) {
      throw new HttpError(409, 'Usuário aguardando aceite — enquanto isso, só retirar o convite', [], ErrorCodes.INVITE_PENDING)
    }
  }
  // A-UC8: vínculo NUNCA aceito — pendente OU retirado — só ativa pelo aceite (o login do titular); nem o Super o ativa pelo cadastro
  const target = linkInstitutionId !== null ? links.find(l => l.institutionId === linkInstitutionId && !l.deleted) : undefined
  if (input.active === 'S' && (target?.invite === 'pending' || target?.invite === 'withdrawn')) {
    throw new HttpError(409, 'Vínculo nunca aceito — só o login do titular o ativa (depois de um novo convite, se foi retirado)', [],
      ErrorCodes.INVITE_PENDING)
  }
  // D-PV48: depois de criada a credencial, NINGUÉM troca a senha pelo cadastro; A-PV23: o ator sem credencial (do setes-sync) recebe a 1ª
  // UMA vez — a criação da credencial, com o e-mail de LOGIN do cadastro (o mesmo da D-AU33)
  let first: { email: string; hash: string } | null = null
  if (input.password) {
    if (await hasCredentialRow(id)) {
      throw new HttpError(409, 'Depois de criada a credencial, só o próprio usuário troca a senha — pelo "Esqueci minha senha"',
        [{ field: 'password', message: 'Senha definida só na criação da credencial (D-PV48)' }], ErrorCodes.PASSWORD_OWNER_ONLY)
    }
    const mailing = await loginMailingEmail(id)
    if (!mailing || !input.email || !sameLoginEmail(mailing, input.email)) {
      throw new HttpError(409, 'O e-mail da 1ª senha é o e-mail de login do cadastro', [{ field: 'email', message: 'E-mail de login imutável' }],
        ErrorCodes.LOGIN_EMAIL_IMMUTABLE)
    }
    first = { email: input.email.trim(), hash: await hashPassword(input.password) }   // D-EA9: antes da transação
  }
  if (!first && linkInstitutionId === null) return
  await retryOnDeadlock(() => withAccessWrite(async conn => {
    if (first) await insertAdminCredential(conn, id, first.email, first.hash)
    if (linkInstitutionId !== null) await setLinkActive(conn, id, linkInstitutionId, input.active!)
  }))
}

// ── vínculos multi-institution (só o Super) e a retirada do convite ─────────────────────────────────────────────────────────────────

function assertSuper(scope: UserScope): void {
  if (!scope.isSuper) throw new HttpError(403, 'Gestão de vínculos multi-institution é exclusiva da equipe Setes', [], ErrorCodes.FORBIDDEN)
}

export async function fetchInstitutionLinks(scope: UserScope, userId: number): Promise<UserInstitutionGrant[]> {
  assertSuper(scope)
  if (!(await userExists(userId))) throw new HttpError(404, 'Usuário não encontrado', undefined, ErrorCodes.NOT_FOUND)
  return listInstitutionLinks(userId)
}

export async function saveInstitutionLinks(scope: UserScope, userId: number, links: InstitutionLinkInput[]): Promise<void> {
  assertSuper(scope)
  if (!(await userExists(userId))) throw new HttpError(404, 'Usuário não encontrado', undefined, ErrorCodes.NOT_FOUND)
  const invited = await retryOnDeadlock(() => withAccessWrite(async conn => setInstitutionLinks(conn, userId, links, scope.userId)))
  for (const institutionId of invited) notifyInvite(userId, institutionId)
}

/** D-UC15: o admin retira no PRÓPRIO estabelecimento; o Super informa o estabelecimento. Só convite pendente (409 INVITE_NOT_PENDING). */
export async function withdrawUserInvite(scope: UserScope, userId: number, institutionId: number | null): Promise<void> {
  const target = scopeInstitution(scope, institutionId)
  if (target === null) {
    throw new HttpError(400, 'Informe o estabelecimento (institutionId) do convite',
      [{ field: 'institutionId', message: 'Obrigatório para o super' }], ErrorCodes.VALIDATION_FAILED)
  }
  await withAccessWrite(async conn => withdrawInvite(conn, userId, target))
  logger.info('Convite retirado', { userId, institutionId: target, byUserId: scope.userId })
}
