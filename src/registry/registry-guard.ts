// Origem: `setes-api src/shared/auth/privilege-catalog.ts` @ `aa94dc0` — `PrivilegeName`/`PRIVILEGE_ID` (:37-61, ids de
// `shared/auth/privileges.ts`), `MENU_PRIVILEGE`, `CONFIGURE_PRIVILEGE`, `CONFIGURE_RULE_KEYS` (:75-84), os tipos `ConsumedPrivilege`/
// `ReservedPrivilege` (:91-120), `pairKey`, `canonicalKey`, `absentMarkHolds`, `isScreen`/`isMenuScreen` (:261-341), `exactName`/
// `collidesWith` (:399-407) e a guarda do catálogo (:507-688); `INTERFACE_KEY_FORM` de `fiscal-api src/access/access.ts:145` @ v6.1.0.
// CÓPIA GÊMEA DE TRANSIÇÃO — morre no setes-api na janela (`setes-api:AUTH.E7.P2`).
// Diferenças da cópia (auth-api:AUTH.E2.P4, mudança 4 da ficha):
//   - a DECLARAÇÃO (o que o código opera — `consumedPrivileges()`, `RESERVED_PRIVILEGES` e `APP_INTERFACE_ROUTE_KEYS` no setes-api) é
//     PARÂMETRO (`RegistryDeclaration`): a auth-api não lê o roteador nem o app do setes-api. A fonte é o arquivo de contrato da
//     auth-api (`contract/registry-declaration.json`, D-AU38 — AUTH.E2.P6); ausente ou vazia, o escritor do registro RECUSA (503
//     `REGISTRY_DECLARATION_MISSING`, `assertRegistryDeclaration`);
//   - D-AU29: sai de `requiredPairsOf` a regra "tem config/campo ⇒ CONFIGURAR" (o par vira derivado — `AUTH.E2.P5.T3`); o `configurable`
//     segue congelando a CHAVE em `interfaceKeyUses`;
//   - sem a conferência do boot (`privilegeCatalogProblems`) nem a fusão com o roteador: ficam no setes-api.
import { HttpError, ErrorCodes } from '../http/errors'

/**
 * A forma CANÔNICA da chave de interface (D-PV42 — a forma das rotas do app). Cópia LITERAL de `fiscal-api src/access/access.ts:145`
 * @ v6.1.0 (`INTERFACE_KEY_FORM`): a auth-api não importa o núcleo (PM-3).
 */
export const INTERFACE_KEY_FORM = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/

/** Nome do privilégio = `tb_privilege.description` — o app compara POR ESTE NOME e a view também (D-PV53). */
export type PrivilegeName =
  | 'INSERIR' | 'ALTERAR' | 'EXCLUIR' | 'IMPRIMIR' | 'FATURAR' | 'VISUALIZAR' | 'CANCELAR' | 'DESCONTO' | 'TRANSMITIR'
  | 'CATALOGAR' | 'CONFIGURAR' | 'CONSULTAR'

/** Nome → id do catálogo (`@shared/auth/privileges`; ids estáveis desde o gestão desktop + seeds 51/55/59/66/68). */
export const PRIVILEGE_ID: Readonly<Record<PrivilegeName, number>> = Object.freeze({
  INSERIR:    1,
  ALTERAR:    2,
  EXCLUIR:    3,
  IMPRIMIR:   4,
  FATURAR:    5,
  VISUALIZAR: 6,
  CANCELAR:   7,
  DESCONTO:   8,
  TRANSMITIR: 9,
  CATALOGAR:  10,
  CONFIGURAR: 11,
  CONSULTAR:  12,
})

const NAME_BY_ID: ReadonlyMap<number, PrivilegeName> =
  new Map(Object.entries(PRIVILEGE_ID).map(([n, id]) => [id, n as PrivilegeName]))

/** O nome de um id do catálogo — `null` fora do vocabulário. */
export const privilegeNameById = (id: number): PrivilegeName | null => NAME_BY_ID.get(Number(id)) ?? null

/**
 * REGRA do menu: o menu (`core.service.getMenus`, costura A1) só mostra a tela com VISUALIZAR na `vw_user_access` — vale para TODA tela
 * (kind 'T'), inclusive as do grupo Super: o menu do super é o catálogo central inteiro filtrado pelo mesmo VISUALIZAR. Sem o par a tela
 * some do menu de todos (o C2 do prompt; para o grupo Super, some até do super). Conferida pela regra, não par a par.
 */
export const MENU_PRIVILEGE: PrivilegeName = 'VISUALIZAR'

/**
 * REGRA do CONFIGURAR (D-PV25/D-PV26): gravar o valor da institution de uma config, ou o required/caption/mask de um campo, da tela X
 * exige CONFIGURAR em X (`@shared/auth/configure-privilege`, dinâmica pela interface ALVO) — o par existe para TODA interface com config
 * ou campo no catálogo (`tb_interface_has_config`/`tb_interface_has_field` vivos) e para estas, que o têm SEMPRE (a "Configurações
 * Gerais" é a dona das configs sem tela). O mesmo critério do seed 68.
 */
export const CONFIGURE_PRIVILEGE: PrivilegeName = 'CONFIGURAR'
export const CONFIGURE_RULE_KEYS: readonly string[] = Object.freeze(['general-configs'])

/**
 * Quem consome: guarda/política do setes-api ('api'), guarda da API da NFS-e ('nfse' — ela lê o veredito pela view do schema do
 * cliente, D-F13/D-AU6), guarda da API da NF-e ('nfe' — auth-api:AUTH.E2.P6, D-AU38), botão do setes-app ('app'). A cerca confere o
 * conjunto EXATO. O rótulo é só o nome: o setes-api é PASSIVO e nunca fala com a API fiscal (D-F4).
 */
export type PrivilegeConsumer = 'api' | 'nfse' | 'nfe' | 'app'
export const PRIVILEGE_CONSUMERS: readonly PrivilegeConsumer[] = Object.freeze(['api', 'nfse', 'nfe', 'app'])

/** As interfaces do RAMO do pedido (`OrderInterfaceKey` do núcleo) — cópia de `setes-api privilege-catalog.ts:68` @ 2f98087. */
export const ORDER_BRANCH_INTERFACES = ['orders', 'service-orders', 'order-returns'] as const

export interface ConsumedPrivilege {
  /** `tb_interface.i18n_key`. */
  interface: string
  privilege: PrivilegeName
  consumers: readonly PrivilegeConsumer[]
  /** Onde (documentação para quem lê; a cerca confere o par e os consumidores, não este texto). */
  where: string
  /**
   * Consumido só porque a guarda resolve a interface pelo RAMO, mas AUSENTE do catálogo por decisão (o motivo). O boot não
   * grita por ele; se o par aparecer no catálogo, o boot avisa para tirar a marca.
   */
  absentBy?: string
  /**
   * Par DERIVADO (D-AU39 — o CONFIGURAR da engrenagem do app, que só aparece com config no catálogo): o código o opera (a cerca o
   * confere), mas o registro NÃO o exige — quem o dá é a `vw_interface_privilege` (D-AU29). Só em CONFIGURAR, com o motivo.
   */
  derivedBy?: string
}

/** O par operado que o REGISTRO exige: nem ausente por decisão (`absentBy`, que não vale para botão) nem derivado (D-AU39). */
export const registryRequires = (c: ConsumedPrivilege): boolean => !absentMarkHolds(c) && !c.derivedBy

/**
 * Par REGISTRADO que nenhum código opera hoje e que uma DECISÃO manda manter (D-PV51: "salvo marca 'reservado' com motivo") — a mesma
 * forma da marca `absentBy`, ao contrário: este TEM de estar no catálogo. A cerca reprova reservado que o código passou a operar
 * (tirar a marca) e o boot grita reservado que saiu do catálogo.
 */
export interface ReservedPrivilege {
  interface: string
  privilege: PrivilegeName
  reason: string
}

/** `interface|id` — a chave dos conjuntos da cerca, do boot e da guarda. */
export const pairKey = (interfaceKey: string, privilegeId: number): string => `${interfaceKey}|${privilegeId}`

/**
 * A chave como o BANCO a compara (`utf8mb4_general_ci` + PAD SPACE): sem caixa, sem acento e sem espaço no fim — é assim que a
 * guarda acha (`'settlements' = 'séttlements'` no banco).
 */
export const canonicalKey = (k: string): string => String(k).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/ +$/, '')

/**
 * D-PV42 (Valdo 2026-10-20): a `i18n_key` é identificador TÉCNICO, em inglês, no formato da rota do app (`/home/<chave>/`):
 * `^[a-z][a-z0-9-]*$` — aqui sem hífen repetido nem no fim (a forma que o DTO já exigia desde a D-PV15). É a forma da BIBLIOTECA do
 * veredito (`fiscal-api/access` · `INTERFACE_KEY_FORM`, pelo adaptador): uma cópia só — a guarda do catálogo e o veredito julgam igual.
 */
export const INTERFACE_KEY_PATTERN: RegExp = INTERFACE_KEY_FORM

/** A marca `absentBy` não vale para par que um BOTÃO consome: botão sem o par no catálogo é o próprio C1 (some até do admin). */
export const absentMarkHolds = (c: ConsumedPrivilege): boolean => !!c.absentBy && !c.consumers.includes('app')

/** Tela (kind 'T', qualquer grupo): o menu a mostra só com VISUALIZAR — a REGRA do menu (comparado como o banco: sem caixa). */
export const isScreen = (kind: string | null | undefined): boolean => canonicalKey(kind ?? 'T') === 't'

/**
 * Tela do menu do CLIENTE: kind 'T' e a marca `vendor_only` = 'N' — o MESMO predicado do setes-api (`isMenuScreen` de
 * `src/shared/auth/privilege-catalog.ts`, setes-api:MENU.E3.P6). auth-api:AUTH.E4.P1 (PM-33, SETES-APP#40): pela MARCA da tela no
 * catálogo central, e não mais pelo nome do grupo padrão (que é só rótulo). Usado pela guarda: tela do cliente que o código usa não vira
 * recurso nem tela da Setes.
 */
export const isMenuScreen = (kind: string | null | undefined, vendorOnly: string | null | undefined): boolean =>
  isScreen(kind) && canonicalKey(vendorOnly ?? 'N') !== 's'

/**
 * O nome do privilégio consumido é EXATO (A-PV26, gate adversarial da costura A1): quem DECIDE é a `vw_user_access` + a biblioteca
 * `fiscal-api/access` — binário, sem PAD SPACE (migration 075) e o vocabulário fechado `PRIVILEGE_NAMES` (D-PV53). O app só recebe o que
 * passou por esse filtro (`accessRows`). Antes da A1 a API decidia pelo ID e o app comparava sem caixa — por isso a regra antiga aceitava
 * 'faturar'; hoje 'faturar' tiraria o FATURAR de todos, inclusive do super.
 */
const exactName = (description: string | null, name: PrivilegeName): boolean => description === name

/**
 * OUTRA linha "com o nome" de um consumido — a comparação MAIS FROUXA de qualquer leitor (caixa e espaços das pontas não contam): uma
 * 2ª 'FATURAR ' (PAD SPACE) ou 'faturar' é sempre recusada/acusada, mesmo que a view de hoje já a ignore (A-PV26).
 */
const collidesWith = (description: string | null, name: PrivilegeName): boolean =>
  description !== null && description.trim().toUpperCase() === name


/**
 * A DECLARAÇÃO do que o código opera (parâmetro — D-AU29/P6). `consumed` = os pares operados; `reserved` = os registrados por decisão;
 * `appRouteKeys` = as chaves que o app usa para ABRIR uma tela (congelam a chave, D-PV42).
 */
export interface RegistryDeclaration {
  consumed: readonly ConsumedPrivilege[]
  reserved: readonly ReservedPrivilege[]
  appRouteKeys: readonly string[]
}

/**
 * Sem declaração, ou com ela VAZIA, o escritor do registro recusa (503) — nunca segue: declaração vazia deixaria o Super tirar do catálogo
 * um par que o código opera (achado do P4). Vazia (auth-api:AUTH.E2.P6, suposição marcada da ficha, aprovada no "sim" do Valdo) = nenhum
 * par operado OU nenhuma chave de rota do app; `reserved` vazio é legítimo. Quem prova que a declaração está COMPLETA é a cerca de
 * igualdade (`npm run test:fence`), não esta guarda.
 */
export function assertRegistryDeclaration(decl: RegistryDeclaration | null | undefined): RegistryDeclaration {
  if (!decl) {
    throw new HttpError(503, 'O registro de interfaces e privilégios não tem a declaração do que o código opera (D-AU38) — '
      + 'a escrita fica recusada', undefined, ErrorCodes.REGISTRY_DECLARATION_MISSING)
  }
  if (!Array.isArray(decl.consumed) || decl.consumed.length === 0 || !Array.isArray(decl.appRouteKeys) || decl.appRouteKeys.length === 0
    || !Array.isArray(decl.reserved)) {
    throw new HttpError(503, 'A declaração do que o código opera está vazia (sem par operado ou sem chave de rota do app) — '
      + 'a escrita do registro fica recusada', undefined, ErrorCodes.REGISTRY_DECLARATION_MISSING)
  }
  return decl
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Guarda do CATÁLOGO em tempo de execução — D-PV15 (= Q-PV17 (a), Valdo 2026-10-18) + D-PV42 (= Q-PV50 (a), Valdo 2026-10-20): as telas
// do Super Interfaces e Privilégios RECUSAM (409, nomeando o consumidor) a mudança que recriaria o C1 na hora — tirar do catálogo um par
// que o código opera (ou que uma regra/reserva exige), renomear QUALQUER chave de interface existente (D-PV42: identificador técnico, não
// se renomeia — mudar é código + seed), excluir/tirar do menu a interface cuja chave o código usa para abrir ou montar uma tela,
// renomear/apagar um privilégio consumido pelo NOME, ou repetir esse nome em outra linha. É integridade do catálogo, não autorização:
// vale também para o super (A-PV14; a D-PV3 trata das verificações de PERMISSÃO). O boot e o teste ao vivo continuam como 2ª e 3ª linha.
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface RequiredPair { privilegeId: number; privilege: PrivilegeName; by: string }

const MENU_BY = 'menu (só entra a tela com VISUALIZAR — de todos, inclusive o super no grupo Super)'
const CONFIGURE_BY = 'regra do CONFIGURAR (Configurações Gerais — D-PV25; o par por config/campo é derivado, D-AU29)'

/** A interface é da REGRA do menu (o CONFIGURAR por config/campo saiu — D-AU29). */
export interface InterfaceRules { screen: boolean }

/**
 * O que o catálogo NÃO pode perder nesta interface: os pares que o código opera (fora os ausentes por decisão) + VISUALIZAR se é tela +
 * CONFIGURAR nas que o têm sempre (`CONFIGURE_RULE_KEYS`) + os reservados. D-AU29: ter config/campo NÃO exige mais o par.
 */
export function requiredPairsOf(
  interfaceKey: string | null | undefined, rules: InterfaceRules,
  decl: RegistryDeclaration,
): RequiredPair[] {
  const { consumed, reserved } = decl
  const out: RequiredPair[] = []
  const k = interfaceKey == null ? null : canonicalKey(interfaceKey)
  const add = (privilege: PrivilegeName, by: string): void => {
    if (!out.some(r => r.privilege === privilege)) out.push({ privilegeId: PRIVILEGE_ID[privilege], privilege, by })
  }
  if (k !== null) {
    for (const c of consumed) if (registryRequires(c) && canonicalKey(c.interface) === k) add(c.privilege, c.where)
  }
  if (rules.screen) add(MENU_PRIVILEGE, MENU_BY)
  // D-AU29 (auth-api:AUTH.E2.P4): SAIU "tem config/campo ⇒ CONFIGURAR" (o par passa a ser DERIVADO numa view — AUTH.E2.P5.T3); ficam os
  // pares que o CÓDIGO exige (`CONFIGURE_RULE_KEYS`, hoje `general-configs`)
  if (k !== null && CONFIGURE_RULE_KEYS.map(canonicalKey).includes(k)) add(CONFIGURE_PRIVILEGE, CONFIGURE_BY)
  if (k !== null) for (const r of reserved) if (canonicalKey(r.interface) === k) add(r.privilege, `reservado: ${r.reason}`)
  return out
}

/**
 * D-PV42 (1): os usos que CONGELAM a chave — a rota do app (`APP_INTERFACE_ROUTE_KEYS`, comparada EXATA como o app procura),
 * configs/campos presos à chave, a "Configurações Gerais", os pares que o código opera e os reservados. Vazio = nenhum código usa.
 */
export function interfaceKeyUses(
  interfaceKey: string | null | undefined, configurable: boolean, decl: RegistryDeclaration,
): string[] {
  const { consumed, reserved, appRouteKeys } = decl
  if (interfaceKey == null || interfaceKey === '') return []
  const k = canonicalKey(interfaceKey)
  const out: string[] = []
  if (appRouteKeys.includes(interfaceKey)) out.push(`o app abre a tela por /home/${interfaceKey}/`)
  if (CONFIGURE_RULE_KEYS.includes(interfaceKey)) out.push('o menu abre o painel de configurações nela (Configurações Gerais)')
  if (configurable) out.push('configurações/campos do catálogo presos à chave')
  const pairs = consumed.filter(c => !absentMarkHolds(c) && canonicalKey(c.interface) === k).map(c => c.privilege)
  if (pairs.length) out.push(`o código opera ${[...new Set(pairs)].join(', ')}`)
  const kept = reserved.filter(r => canonicalKey(r.interface) === k).map(r => r.privilege)
  if (kept.length) out.push(`reservados por decisão: ${kept.join(', ')}`)
  return out
}

/** Quem consome o privilégio PELO NOME (app e view comparam a descrição) — vazio = livre para renomear/apagar. */
export function privilegeConsumersOf(privilegeId: number, consumed: readonly ConsumedPrivilege[]): string[] {
  const out = consumed.filter(c => !absentMarkHolds(c) && PRIVILEGE_ID[c.privilege] === privilegeId).map(c => `${c.interface}: ${c.where}`)
  if (PRIVILEGE_ID[MENU_PRIVILEGE] === privilegeId) out.push(MENU_BY)
  if (PRIVILEGE_ID[CONFIGURE_PRIVILEGE] === privilegeId && CONFIGURE_RULE_KEYS.length) out.push(CONFIGURE_BY)
  return out
}

/** O nome canônico de um id consumido (VISUALIZAR/FATURAR/…) — null se o id não é consumido. */
function consumedNameOf(privilegeId: number, consumed: readonly ConsumedPrivilege[]): PrivilegeName | null {
  if (!privilegeConsumersOf(privilegeId, consumed).length) return null
  return privilegeNameById(privilegeId)
}

/** Os primeiros consumidores (a mensagem do 409 não vira um livro: o roteador põe dezenas por verbo). */
const brief = (items: readonly string[], max = 3): string =>
  items.slice(0, max).join(' · ') + (items.length > max ? ` (e mais ${items.length - max})` : '')

export interface CatalogViolation {
  // os três últimos: o nome do catálogo é único no banco (script 77 — D-PV63/A-PV28); a tela nunca revive linha excluída
  code: 'CATALOG_PAIR_IN_USE' | 'INTERFACE_KEY_IN_USE' | 'PRIVILEGE_IN_USE'
    | 'INTERFACE_KEY_RETIRED' | 'PRIVILEGE_NAME_TAKEN' | 'PRIVILEGE_NAME_RETIRED'
  field: string
  message: string
}

/** O estado de uma interface no catálogo (antes ou depois da mudança). */
export interface InterfaceCatalogState {
  i18nKey: string | null | undefined
  kind: string | null | undefined
  groupDefault: string | null | undefined
  /** A marca "tela só da Setes" (`vendor_only`, auth-api:AUTH.E4.P1): 'S' da Setes, 'N' do cliente. */
  vendorOnly?: string | null | undefined
  privilegeIds: readonly number[]
  /** Tem config ou campo no catálogo (o service lê do banco; ausente = não). */
  configurable?: boolean
}

/**
 * A mudança numa interface (`before` null = criação; `after` null = exclusão) recria o C1 ou quebra uma chave usada? Recusa:
 * (1) trocar a chave de uma interface que JÁ TEM chave — sempre (D-PV42 (2): identificador técnico, não se renomeia; dar a 1ª chave a
 * uma interface sem chave é o nascimento dela, não renomear); (2) excluir a interface cuja chave o código usa (D-PV42 (1)); (3) tela
 * do menu do cliente que o código usa virar recurso (R) ou tela da Setes (a marca `vendorOnly` 'S' — auth-api:AUTH.E4.P1); (4) o estado novo sem um par exigido. A chave REPETIDA
 * em outra interface viva é conferida pelo service (precisa do banco).
 */
export function interfaceCatalogViolations(
  before: InterfaceCatalogState | null, after: InterfaceCatalogState | null, decl: RegistryDeclaration,
): CatalogViolation[] {
  const out: CatalogViolation[] = []
  if (before) {
    const beforeKey = before.i18nKey ?? ''
    const uses = interfaceKeyUses(before.i18nKey, before.configurable ?? false, decl)
    const usedBy = uses.length ? `: ${brief(uses)}` : ''
    // EXATA (gate adversarial do delta da D-PV15): o app procura a rota com a chave exata — trocar só a caixa, o acento ou o espaço do
    // fim já esconde a tela; a colação do banco fica para a chave REPETIDA
    if (after && beforeKey !== '' && beforeKey !== (after.i18nKey ?? '')) {
      out.push({
        code: 'INTERFACE_KEY_IN_USE', field: 'i18nKey',
        message: `A chave "${beforeKey}" é identificador técnico e não se renomeia (D-PV42) — mudar uma chave é código + seed ` +
          `coordenados${usedBy}`,
      })
    }
    if (!after && uses.length) {
      out.push({ code: 'INTERFACE_KEY_IN_USE', field: 'id', message: `A interface "${beforeKey}" é usada pelo código — não pode ser excluída${usedBy}` })
    }
    // tela do menu que o código usa não vira recurso (R) nem tela da Setes: ficaria inalcançável para todos os clientes. O grupo padrão
    // é só rótulo (auth-api:AUTH.E4.P1, SETES-APP#40): trocá-lo não muda quem vê a tela
    if (uses.length && after && isMenuScreen(before.kind, before.vendorOnly) && !isMenuScreen(after.kind, after.vendorOnly)) {
      out.push({
        code: 'INTERFACE_KEY_IN_USE', field: isScreen(after.kind) ? 'vendorOnly' : 'kind',
        message: `A interface "${beforeKey}" é tela do menu e o código a usa — não pode virar recurso (R) nem tela da Setes${usedBy}`,
      })
    }
  }
  if (after) {
    const have = new Set(after.privilegeIds.map(Number))
    const rules: InterfaceRules = { screen: isScreen(after.kind) }
    for (const r of requiredPairsOf(after.i18nKey, rules, decl)) {
      if (have.has(r.privilegeId)) continue
      out.push({
        code: 'CATALOG_PAIR_IN_USE', field: 'privilegeIds',
        message: `${r.privilege} (${r.privilegeId}) não pode sair do catálogo de "${after.i18nKey ?? '(sem chave)'}" — usado por: ${r.by}`,
      })
    }
  }
  return out
}

/**
 * A mudança num privilégio (`id` null = criação; `description` null = exclusão) recria o C1? Recusa: apagar ou renomear um
 * privilégio que o código consome pelo NOME — EXATO, nem a caixa muda (view + biblioteca — D-PV53/A-PV26) — e dar a OUTRA linha o nome
 * de um privilégio consumido, na comparação mais frouxa (caixa e espaços das pontas não contam — um 2º verbo confundido com o 1º).
 */
export function privilegeCatalogViolations(
  id: number | null, description: string | null, decl: RegistryDeclaration,
): CatalogViolation[] {
  const { consumed } = decl
  const out: CatalogViolation[] = []
  const own = id === null ? null : consumedNameOf(id, consumed)
  if (own && (description === null || !exactName(description, own))) {
    out.push({
      code: 'PRIVILEGE_IN_USE', field: description === null ? 'id' : 'description',
      message: `O privilégio ${own} (${id}) é consumido pelo NOME — ${description === null ? 'não pode ser excluído' : `o nome tem de ser "${own}"`}: ` +
        brief(privilegeConsumersOf(id!, consumed)),
    })
  }
  if (description !== null) {
    for (const name of Object.keys(PRIVILEGE_ID) as PrivilegeName[]) {
      const pid = PRIVILEGE_ID[name]
      // A-PV27 (gate adversarial do delta da costura A1): TODO o vocabulário fechado da biblioteca (`PRIVILEGE_NAMES`), consumido ou não
      // — a view e a biblioteca leem QUALQUER linha com esse nome como o verbo (ex.: um 2º CATALOGAR antes do seed 66 da `merchandise`)
      if (pid === id || !collidesWith(description, name)) continue
      out.push({
        code: 'PRIVILEGE_IN_USE', field: 'description',
        message: `"${description}" é o nome do privilégio ${name} (${pid}) do vocabulário do veredito — outra linha com o mesmo nome seria ` +
          'lida como ele',
      })
    }
  }
  return out
}

const VIOLATION_PRIORITY: readonly CatalogViolation['code'][] = [
  'INTERFACE_KEY_IN_USE', 'INTERFACE_KEY_RETIRED', 'PRIVILEGE_IN_USE', 'PRIVILEGE_NAME_TAKEN', 'PRIVILEGE_NAME_RETIRED', 'CATALOG_PAIR_IN_USE',
]

/** 409 com TODAS as violações em `fields[]` (a tela mostra a primeira; o código do erro é o da mais grave). */
export function assertNoCatalogViolation(violations: readonly CatalogViolation[]): void {
  if (!violations.length) return
  const code = VIOLATION_PRIORITY.find(c => violations.some(v => v.code === c))!
  const first = violations.find(v => v.code === code)!
  throw new HttpError(409, violations.length === 1 ? first.message : `${first.message} (e mais ${violations.length - 1})`,
    violations.map(v => ({ field: v.field, message: v.message })), ErrorCodes[code])
}
