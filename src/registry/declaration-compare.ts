// A declaração do que o código opera — COMPOR (o gerador, `scripts/make-registry-declaration.ts`) e CONFERIR contra o código (a cerca,
// `npm run test:fence`) — auth-api:AUTH.E2.P6 (D-AU38, D-AU39). PURO: as leituras de pasta irmã ficam no script e na cerca; aqui só entram
// os dados já lidos (a saída de `scripts/setes-api-declaration.ts`, os pares das varreduras), para as mutações serem provadas no `npm test`.
import {
  ConsumedPrivilege, ReservedPrivilege, PrivilegeConsumer, PrivilegeName, PRIVILEGE_CONSUMERS, PRIVILEGE_ID, CONFIGURE_PRIVILEGE,
  pairKey, canonicalKey, privilegeNameById,
} from './registry-guard'

/** Uma rota da guarda por roteador do setes-api (`listGatedRoutes()` — D-PV14), como o script a grava. */
export interface GatedRoute {
  moduleKey: string
  method: string
  path: string
  privilegeId: number | null
  interfaces: readonly string[]
  dynamic?: boolean
  delegatedSuper?: boolean
  reason?: string
}

/** A saída de `scripts/setes-api-declaration.ts` (rodado dentro do setes-api). */
export interface SetesApiDeclarationDoc {
  commit: string
  gatedModules: readonly string[]
  routes: readonly GatedRoute[]
  consumed: readonly ConsumedPrivilege[]
  reserved: readonly ReservedPrivilege[]
  appRouteKeys: readonly string[]
}

/** Um par achado no código por uma varredura (o `FoundPair` do predicado). */
export interface CodePair { interface: string; privilege: PrivilegeName; consumer: PrivilegeConsumer; site: string }

/** O arquivo de contrato (`contract/registry-declaration.json`). `source` é informativo — FORA de toda comparação. */
export interface RegistryDeclarationDoc {
  $comment: string
  source: Record<string, string>
  consumed: ConsumedPrivilege[]
  reserved: ReservedPrivilege[]
  appRouteKeys: string[]
}

/** O CONFIGURAR da engrenagem do app (`RegisterConfigButton`): só aparece com config no catálogo — par DERIVADO (D-AU39). */
export const GEAR_WHERE = /RegisterConfigButton/
export const DERIVED_GEAR = 'D-AU39: o CONFIGURAR da engrenagem do app só aparece com config no catálogo — par derivado (D-AU29, ' +
  'vw_interface_privilege); o registro não o exige'

export const DECLARATION_COMMENT = 'Declaração do que o código opera (D-AU38, auth-api:AUTH.E2.P6) — gerada por ' +
  'scripts/make-registry-declaration.ts; conferida contra o código do setes-api, da nfse-api, da nfe-api e do setes-app por ' +
  '`npm run test:fence`. Regra: D:\\Vault\\projetos\\auth-api\\SUBJECT\\OPERACAO\\skills\\interface-e-privilegios.md (D-AU37).'

const MAX_SITES_IN_WHERE = 4
const sortConsumers = (cs: readonly PrivilegeConsumer[]): PrivilegeConsumer[] =>
  PRIVILEGE_CONSUMERS.filter(c => cs.includes(c))
const byPair = (a: { interface: string; privilege: string }, b: { interface: string; privilege: string }): number =>
  a.interface.localeCompare(b.interface) || PRIVILEGE_ID[a.privilege as PrivilegeName] - PRIVILEGE_ID[b.privilege as PrivilegeName]

/**
 * COMPÕE a declaração: a lista do setes-api (lista à mão ∪ tabela do roteador, consumidores `api`/`nfse`/`app`) ∪ os pares da nfe-api
 * (consumidor `nfe`, pela varredura), com o CONFIGURAR da engrenagem marcado como derivado (D-AU39). Estável (ordenada).
 */
export function composeDeclaration(
  setes: SetesApiDeclarationDoc, nfePairs: readonly CodePair[], source: Record<string, string>,
): RegistryDeclarationDoc {
  const out = new Map<string, ConsumedPrivilege>()
  for (const c of setes.consumed) {
    const e: ConsumedPrivilege = {
      interface: c.interface, privilege: c.privilege, consumers: sortConsumers(c.consumers), where: c.where,
      ...(c.absentBy ? { absentBy: c.absentBy } : {}),
    }
    if (c.privilege === CONFIGURE_PRIVILEGE && GEAR_WHERE.test(c.where) && c.consumers.length === 1 && c.consumers[0] === 'app') {
      e.derivedBy = DERIVED_GEAR
    }
    out.set(pairKey(canonicalKey(c.interface), PRIVILEGE_ID[c.privilege]), e)
  }
  const nfeSites = new Map<string, { interface: string; privilege: PrivilegeName; sites: string[] }>()
  for (const p of nfePairs) {
    const k = pairKey(canonicalKey(p.interface), PRIVILEGE_ID[p.privilege])
    if (!nfeSites.has(k)) nfeSites.set(k, { interface: p.interface, privilege: p.privilege, sites: [] })
    const e = nfeSites.get(k)!
    if (!e.sites.includes(p.site)) e.sites.push(p.site)
  }
  for (const [k, n] of nfeSites) {
    const where = `API da NF-e: ${n.sites.slice(0, MAX_SITES_IN_WHERE).join(', ')}` +
      (n.sites.length > MAX_SITES_IN_WHERE ? ` (+${n.sites.length - MAX_SITES_IN_WHERE})` : '')
    const prev = out.get(k)
    if (!prev) { out.set(k, { interface: n.interface, privilege: n.privilege, consumers: ['nfe'], where }); continue }
    out.set(k, { ...prev, consumers: sortConsumers([...prev.consumers, 'nfe']), where: `${prev.where} · ${where}` })
  }
  return {
    $comment: DECLARATION_COMMENT,
    source,
    consumed: [...out.values()].sort(byPair),
    reserved: [...setes.reserved].map(r => ({ interface: r.interface, privilege: r.privilege, reason: r.reason })).sort(byPair),
    appRouteKeys: [...setes.appRouteKeys].sort(),
  }
}

/** O que a comparação vê de uma declaração: sem `source`, sem `where`, sem `$comment` (`--check` e cerca). */
export function comparableDeclaration(d: { consumed: readonly ConsumedPrivilege[]; reserved: readonly ReservedPrivilege[]; appRouteKeys: readonly string[] }): string {
  return JSON.stringify({
    consumed: [...d.consumed].sort(byPair).map(c => [canonicalKey(c.interface), c.privilege, sortConsumers(c.consumers), c.absentBy ?? null,
      c.derivedBy ?? null]),
    reserved: [...d.reserved].sort(byPair).map(r => [canonicalKey(r.interface), r.privilege, r.reason]),
    appRouteKeys: [...d.appRouteKeys].sort(),
  })
}

/**
 * Os pares da guarda POR ROTEADOR (D-PV2), da MESMA tabela que ela usa (D-PV14) — cópia de `setes-api privilege-catalog.ts:290`
 * (`routerConsumedPrivileges`) @ 2f98087: cada rota com privilégio dá (interface, verbo) para cada interface que pode conferir; a rota
 * aberta (`privilegeId` nulo) fica fora; id fora do vocabulário não vira par (a cerca reprova a rota).
 */
export function routerPairs(routes: readonly GatedRoute[]): CodePair[] {
  const out: CodePair[] = []
  for (const r of routes) {
    if (r.privilegeId === null) continue
    const privilege = privilegeNameById(r.privilegeId)
    if (!privilege) continue
    const site = `${r.method} /api/${r.moduleKey}${r.path === '/' ? '' : r.path}`
    for (const k of r.interfaces) out.push({ interface: k, privilege, consumer: 'api', site: `guarda por roteador (D-PV2): ${site}` })
  }
  return out
}

/** As rotas cujo privilégio não está no vocabulário (reprova — a tabela só usa verbos do catálogo). */
export function routesOutsideVocabulary(routes: readonly GatedRoute[]): string[] {
  return routes.filter(r => r.privilegeId !== null && !privilegeNameById(r.privilegeId))
    .map(r => `${r.method} /api/${r.moduleKey}${r.path}: privilégio ${r.privilegeId}`)
}

/** Um problema da igualdade código × declaração, com a classe (para o teste dizer QUAL). */
export interface DeclarationProblem { kind: string; detail: string }

/**
 * A IGUALDADE da D-PV51 entre o código e a declaração, por interface e nos dois sentidos (D-AU38): todo par operado está declarado;
 * todo par declarado é operado, com os consumidores EXATOS; reservado nunca é operado; a marca `absentBy` nunca em par de botão nem em
 * par que a guarda por roteador pergunta; `appRouteKeys` = o `interfaceRoutes` do app. Puro: o código já vem lido.
 */
export function declarationProblems(
  code: readonly CodePair[], decl: { consumed: readonly ConsumedPrivilege[]; reserved: readonly ReservedPrivilege[]; appRouteKeys: readonly string[] },
  appRouteKeys: readonly string[],
): DeclarationProblem[] {
  const problems: DeclarationProblem[] = []
  const operated = new Map<string, { interface: string; privilege: PrivilegeName; consumers: Set<PrivilegeConsumer>; sites: string[] }>()
  for (const p of code) {
    const k = pairKey(canonicalKey(p.interface), PRIVILEGE_ID[p.privilege])
    if (!operated.has(k)) operated.set(k, { interface: p.interface, privilege: p.privilege, consumers: new Set(), sites: [] })
    const e = operated.get(k)!
    e.consumers.add(p.consumer)
    e.sites.push(p.site)
  }
  const declared = new Map(decl.consumed.map(c => [pairKey(canonicalKey(c.interface), PRIVILEGE_ID[c.privilege]), c] as const))
  for (const [k, o] of operated) {
    const d = declared.get(k)
    const got = sortConsumers([...o.consumers])
    if (!d) {
      problems.push({ kind: 'operado-sem-declaracao',
        detail: `${o.interface} × ${o.privilege} operado (${got.join('+')}) e não declarado — ${o.sites.slice(0, 3).join('; ')}` })
      continue
    }
    const want = sortConsumers(d.consumers)
    if (want.join('+') !== got.join('+')) {
      problems.push({ kind: 'consumidores', detail: `${o.interface} × ${o.privilege}: o código mostra ${got.join('+')}, a declaração diz ${want.join('+')}` })
    }
    if (d.absentBy && (got.includes('app') || o.sites.some(s => s.startsWith('guarda por roteador')))) {
      problems.push({ kind: 'ausente-em-botao-ou-roteador', detail: `${o.interface} × ${o.privilege}: marca "ausente por decisão" em par de botão ou da guarda por roteador` })
    }
  }
  for (const [k, d] of declared) {
    if (!operated.has(k)) problems.push({ kind: 'declarado-sem-codigo', detail: `${d.interface} × ${d.privilege} declarado (${d.consumers.join('+')}) e nenhum código o opera` })
  }
  for (const r of decl.reserved) {
    const k = pairKey(canonicalKey(r.interface), PRIVILEGE_ID[r.privilege])
    if (operated.has(k)) problems.push({ kind: 'reservado-operado', detail: `${r.interface} × ${r.privilege} reservado e operado pelo código (tirar a marca)` })
  }
  const a = [...new Set(appRouteKeys)].sort()
  const b = [...new Set(decl.appRouteKeys)].sort()
  for (const k of a) if (!b.includes(k)) problems.push({ kind: 'chave-de-rota', detail: `${k}: o app abre a tela por esta chave e ela não está em appRouteKeys` })
  for (const k of b) if (!a.includes(k)) problems.push({ kind: 'chave-de-rota', detail: `${k}: em appRouteKeys e o app não a usa` })
  return problems
}
