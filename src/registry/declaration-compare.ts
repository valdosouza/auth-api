// A declaração do que o código opera — COMPOR (o gerador, `scripts/make-registry-declaration.ts`) e CONFERIR contra o código (a cerca,
// `npm run test:fence`) — auth-api:AUTH.E2.P6 (D-AU38, D-AU39). PURO: as leituras de pasta irmã ficam no script, na cerca e no leitor
// (`src/test-setup/registry-code.ts`); aqui só entram os dados já lidos (a saída de `scripts/setes-api-declaration.ts`, os pares das
// varreduras), para as mutações serem provadas no `npm test`. auth-api:AUTH.E2.P11 (D-AU47): a composição parte do CÓDIGO das irmãs, não
// mais da lista do setes-api (`consumedPrivileges()`, que desde o 241f8bf de lá é a própria declaração).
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

/**
 * A saída de `scripts/setes-api-declaration.ts` (rodado dentro do setes-api): só a tabela da guarda por roteador, que existe com o gateway
 * montado. Desde o auth-api:AUTH.E2.P11 (D-AU47) ela não traz mais a lista do que o setes-api opera, os reservados nem as chaves de rota:
 * no setes-api os três SÃO a declaração (o gerador lia a si mesmo); o resto vem da varredura do código.
 */
export interface SetesApiDeclarationDoc {
  commit: string
  gatedModules: readonly string[]
  routes: readonly GatedRoute[]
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

/** O sítio do CONFIGURAR da engrenagem do app (`RegisterConfigButton`), como a varredura do app o devolve (site compartilhado). */
export const GEAR_SITE = "apps/web/lib/app/shared/register/register_config_button.dart: can('CONFIGURAR')"
export const DERIVED_GEAR = 'D-AU39: o CONFIGURAR da engrenagem do app só aparece com config no catálogo — par derivado (D-AU29, ' +
  'vw_interface_privilege); o registro não o exige'

export const DECLARATION_COMMENT = 'Declaração do que o código opera (D-AU38, auth-api:AUTH.E2.P6) — gerada por ' +
  'scripts/make-registry-declaration.ts; conferida contra o código do setes-api, da nfse-api, da nfe-api e do setes-app por ' +
  '`npm run test:fence`. Regra: D:\\Vault\\projetos\\auth-api\\SUBJECT\\OPERACAO\\skills\\interface-e-privilegios.md (D-AU37).'

/** O prefixo do sítio da guarda por roteador (`routerPairs`). */
export const ROUTER_SITE = 'guarda por roteador (D-PV2): '

const MAX_SITES_IN_WHERE = 4
const sortConsumers = (cs: readonly PrivilegeConsumer[]): PrivilegeConsumer[] =>
  PRIVILEGE_CONSUMERS.filter(c => cs.includes(c))
const byPair = (a: { interface: string; privilege: string }, b: { interface: string; privilege: string }): number =>
  a.interface.localeCompare(b.interface) || PRIVILEGE_ID[a.privilege as PrivilegeName] - PRIVILEGE_ID[b.privilege as PrivilegeName]
const listSites = (sites: readonly string[]): string =>
  sites.slice(0, MAX_SITES_IN_WHERE).join(', ') + (sites.length > MAX_SITES_IN_WHERE ? ` (+${sites.length - MAX_SITES_IN_WHERE})` : '')
const SITE_LABEL: Readonly<Record<PrivilegeConsumer, string>> = { api: 'setes-api', nfse: 'API da NFS-e', nfe: 'API da NF-e', app: 'app' }

/** O "onde" de um par NOVO (ou de consumidores mudados): os sítios do código, por consumidor, até 4 e "(+N)". */
function whereFromSites(sites: ReadonlyMap<PrivilegeConsumer, readonly string[]>): string {
  const parts: string[] = []
  for (const c of PRIVILEGE_CONSUMERS) {
    const list = sites.get(c)
    if (!list) continue
    const router = list.filter(s => s.startsWith(ROUTER_SITE)).map(s => s.slice(ROUTER_SITE.length))
    const other = list.filter(s => !s.startsWith(ROUTER_SITE))
    if (other.length) parts.push(`${SITE_LABEL[c]}: ${listSites(other)}`)
    if (router.length) parts.push(`${ROUTER_SITE}${listSites(router)}`)
  }
  return parts.join(' · ')
}

/** A declaração composta do código e o que impede gerá-la (vazio = serve). */
export interface ComposedDeclaration { declaration: RegistryDeclarationDoc; problems: string[] }

/**
 * COMPÕE a declaração do CÓDIGO das irmãs (D-AU47): os pares operados com os consumidores que o código mostra (`api` — as primitivas e
 * a guarda por roteador do setes-api —, `nfse`, `nfe`, `app`), as chaves com que o app abre uma tela e, da declaração ANTERIOR, só o que
 * não é código — os reservados e a marca `absentBy` (decisões, D-PV51) — e o "onde" do par que segue igual (o texto é lido por gente no 409
 * do registro; o par novo, ou de consumidores mudados, ganha os sítios do código). O CONFIGURAR só do app vindo SÓ da engrenagem é
 * derivado (D-AU39). Problemas (o gerador recusa e o caso volta ao Valdo): CONFIGURAR só do app com a engrenagem E outro sítio do app (a
 * D-AU39 não trata o caso misto) e `absentBy` de par que o código não opera mais (a marca de decisão não some calada). Estável (ordenada).
 */
export function composeDeclaration(
  code: readonly CodePair[],
  previous: { consumed: readonly ConsumedPrivilege[]; reserved: readonly ReservedPrivilege[] },
  appRouteKeys: readonly string[],
  source: Record<string, string>,
): ComposedDeclaration {
  const problems: string[] = []
  const operated = new Map<string, { interface: string; privilege: PrivilegeName; sites: Map<PrivilegeConsumer, string[]> }>()
  for (const p of code) {
    const k = pairKey(canonicalKey(p.interface), PRIVILEGE_ID[p.privilege])
    if (!operated.has(k)) operated.set(k, { interface: p.interface, privilege: p.privilege, sites: new Map() })
    const e = operated.get(k)!
    if (!e.sites.has(p.consumer)) e.sites.set(p.consumer, [])
    const list = e.sites.get(p.consumer)!
    if (!list.includes(p.site)) list.push(p.site)
  }
  const before = new Map(previous.consumed.map(c => [pairKey(canonicalKey(c.interface), PRIVILEGE_ID[c.privilege]), c] as const))
  const consumed: ConsumedPrivilege[] = []
  for (const [k, o] of operated) {
    const consumers = sortConsumers([...o.sites.keys()])
    const prev = before.get(k)
    const same = !!prev && sortConsumers(prev.consumers).join('+') === consumers.join('+')
    const e: ConsumedPrivilege = {
      interface: same ? prev!.interface : o.interface, privilege: o.privilege, consumers,
      where: same ? prev!.where : whereFromSites(o.sites),
      ...(prev?.absentBy ? { absentBy: prev.absentBy } : {}),
    }
    if (o.privilege === CONFIGURE_PRIVILEGE && consumers.length === 1 && consumers[0] === 'app') {
      const app = o.sites.get('app')!
      if (app.every(s => s === GEAR_SITE)) e.derivedBy = DERIVED_GEAR
      else if (app.includes(GEAR_SITE)) {
        problems.push(`${o.interface} × CONFIGURAR: a engrenagem E outro sítio do app (${app.filter(s => s !== GEAR_SITE).join(', ')}) — ` +
          'a D-AU39 não diz se o par é derivado (pergunta ao Valdo)')
      }
    }
    consumed.push(e)
  }
  for (const [k, c] of before) {
    if (c.absentBy && !operated.has(k)) {
      problems.push(`${c.interface} × ${c.privilege}: marca "ausente por decisão" (${c.absentBy}) em par que o código não opera mais — ` +
        'a marca de decisão não sai calada (pergunta ao Valdo)')
    }
  }
  return {
    declaration: {
      $comment: DECLARATION_COMMENT,
      source,
      consumed: consumed.sort(byPair),
      reserved: [...previous.reserved].map(r => ({ interface: r.interface, privilege: r.privilege, reason: r.reason })).sort(byPair),
      appRouteKeys: [...appRouteKeys].sort(),
    },
    problems,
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
    for (const k of r.interfaces) out.push({ interface: k, privilege, consumer: 'api', site: `${ROUTER_SITE}${site}` })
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
