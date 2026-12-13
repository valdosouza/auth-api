// A FONTE da declaração do registro — o arquivo de contrato da auth-api `contract/registry-declaration.json` (D-AU38, auth-api:AUTH.E2.P6;
// no pacote como `auth-api/registry-declaration.json`): o que o código do setes-api, da nfse-api, da nfe-api e do setes-app opera, os
// reservados e as chaves de rota do app. Gerado por `scripts/make-registry-declaration.ts` e conferido contra o código das três APIs e do
// app pela cerca de igualdade (`npm run test:fence`). Ausente, ilegível, de forma errada ou VAZIO, o escritor do registro RECUSA com 503
// `REGISTRY_DECLARATION_MISSING` — nunca segue com declaração vazia, que deixaria o Super tirar do catálogo um par que o código opera.
// **Suposição marcada da ficha**: o serviço roda do repositório construído, com `contract/` ao lado de `dist/` (como hoje); o pacote não
// leva o servidor. Os testes podem injetar uma declaração (`setRegistryDeclaration`).
import fs from 'fs'
import path from 'path'
import { HttpError, ErrorCodes } from '../http/errors'
import {
  RegistryDeclaration, ConsumedPrivilege, ReservedPrivilege, assertRegistryDeclaration, INTERFACE_KEY_FORM, PRIVILEGE_ID,
  PRIVILEGE_CONSUMERS, CONFIGURE_PRIVILEGE, canonicalKey, pairKey,
} from './registry-guard'

/** O arquivo de contrato — de `src/registry/` e de `dist/registry/` é o mesmo `../../contract/`. */
export const DECLARATION_FILE = path.join(__dirname, '..', '..', 'contract', 'registry-declaration.json')

let injected: RegistryDeclaration | null = null
let fromFile: RegistryDeclaration | null = null

/** Só testes: injeta a declaração que o escritor usa; `null` volta ao arquivo de contrato. */
export function setRegistryDeclaration(decl: RegistryDeclaration | null): void {
  injected = decl
}

const missing = (why: string, fields?: { field: string; message: string }[]): HttpError =>
  new HttpError(503, `A declaração do que o código opera (D-AU38) não serve: ${why} — a escrita do registro fica recusada`, fields,
    ErrorCodes.REGISTRY_DECLARATION_MISSING)

/** O motivo de um reservado: a regra EXATA da cerca do setes-api (`privilege-catalog-fence.test.ts:306`) — ≥ 20 caracteres e a decisão. */
export const RESERVED_REASON_FORM = /D-PV\d+|A-PV\d+/

/** Problemas de FORMA da declaração (vazio = serve). A igualdade com o código é da cerca, não daqui. */
export function declarationFormProblems(decl: RegistryDeclaration): string[] {
  const out: string[] = []
  const isText = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0
  const seen = new Set<string>()
  decl.consumed.forEach((c: ConsumedPrivilege, i) => {
    const at = `consumed[${i}] ${c?.interface}|${c?.privilege}`
    if (!isText(c?.interface) || !INTERFACE_KEY_FORM.test(c.interface)) out.push(`${at}: chave fora da forma (D-PV42)`)
    if (!(c?.privilege in PRIVILEGE_ID)) out.push(`${at}: verbo fora do vocabulário`)
    const cons = Array.isArray(c?.consumers) ? c.consumers : []
    if (cons.length === 0 || cons.some(x => !PRIVILEGE_CONSUMERS.includes(x)) || new Set(cons).size !== cons.length) {
      out.push(`${at}: consumidores vazios, repetidos ou fora de ${PRIVILEGE_CONSUMERS.join('/')}`)
    }
    if (!isText(c?.where)) out.push(`${at}: sem o "onde"`)
    if (c?.absentBy !== undefined && !isText(c.absentBy)) out.push(`${at}: "ausente por decisão" sem motivo`)
    if (c?.derivedBy !== undefined && (c.privilege !== CONFIGURE_PRIVILEGE || !isText(c.derivedBy) || !/D-AU29/.test(c.derivedBy))) {
      out.push(`${at}: "derivado" só em CONFIGURAR, com o motivo citando a D-AU29 (D-AU39)`)
    }
    if (isText(c?.interface) && c?.privilege in PRIVILEGE_ID) {
      const k = pairKey(canonicalKey(c.interface), PRIVILEGE_ID[c.privilege])
      if (seen.has(k)) out.push(`${at}: par repetido`)
      seen.add(k)
    }
  })
  const seenReserved = new Set<string>()
  decl.reserved.forEach((r: ReservedPrivilege, i) => {
    const at = `reserved[${i}] ${r?.interface}|${r?.privilege}`
    if (!isText(r?.interface) || !INTERFACE_KEY_FORM.test(r.interface)) out.push(`${at}: chave fora da forma (D-PV42)`)
    if (!(r?.privilege in PRIVILEGE_ID)) out.push(`${at}: verbo fora do vocabulário`)
    if (!isText(r?.reason) || r.reason.trim().length < 20 || !RESERVED_REASON_FORM.test(r.reason)) {
      out.push(`${at}: reservado sem o motivo com a decisão (D-PV51)`)
    }
    if (isText(r?.interface) && r?.privilege in PRIVILEGE_ID) {
      const k = pairKey(canonicalKey(r.interface), PRIVILEGE_ID[r.privilege])
      if (seen.has(k)) out.push(`${at}: reservado e operado ao mesmo tempo (tirar a marca)`)
      if (seenReserved.has(k)) out.push(`${at}: reservado repetido`)
      seenReserved.add(k)
    }
  })
  const keys = new Set<string>()
  decl.appRouteKeys.forEach((k, i) => {
    if (!isText(k) || !INTERFACE_KEY_FORM.test(k)) out.push(`appRouteKeys[${i}] ${k}: chave fora da forma (D-PV42)`)
    if (keys.has(k)) out.push(`appRouteKeys[${i}] ${k}: repetida`)
    keys.add(k)
  })
  return out
}

/** Lê e confere o arquivo (pura no que importa: o caminho é parâmetro). Ausente, ilegível, vazio ou de forma errada → 503. */
export function loadRegistryDeclaration(file: string = DECLARATION_FILE): RegistryDeclaration {
  let raw: string
  try { raw = fs.readFileSync(file, 'utf8') } catch { throw missing(`o arquivo ${path.basename(file)} não existe`) }
  let doc: Partial<RegistryDeclaration> | null
  try { doc = JSON.parse(raw) as Partial<RegistryDeclaration> | null } catch { throw missing('o arquivo não é JSON') }
  if (!doc || typeof doc !== 'object') throw missing('o arquivo não tem a declaração')
  const decl = assertRegistryDeclaration({
    consumed: doc.consumed as RegistryDeclaration['consumed'], reserved: doc.reserved as RegistryDeclaration['reserved'],
    appRouteKeys: doc.appRouteKeys as RegistryDeclaration['appRouteKeys'],
  })
  const problems = declarationFormProblems(decl)
  if (problems.length > 0) throw missing('forma errada', problems.slice(0, 20).map(m => ({ field: 'registry-declaration', message: m })))
  return Object.freeze({
    consumed: Object.freeze(decl.consumed.map(c => Object.freeze({ ...c, consumers: Object.freeze([...c.consumers]) }))),
    reserved: Object.freeze(decl.reserved.map(r => Object.freeze({ ...r }))),
    appRouteKeys: Object.freeze([...decl.appRouteKeys]),
  })
}

/** A declaração vigente: a injetada (testes) ou a do arquivo de contrato (lida uma vez); sem ela, ou vazia, 503. */
export function registryDeclaration(): RegistryDeclaration {
  if (injected) return assertRegistryDeclaration(injected)
  if (!fromFile) fromFile = loadRegistryDeclaration()
  return fromFile
}
