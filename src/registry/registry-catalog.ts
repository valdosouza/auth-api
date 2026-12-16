// A CONFERÊNCIA do catálogo contra a declaração — o lado "catálogo" da cerca de igualdade (auth-api:AUTH.E2.P6, D-AU38; D-PV51, ficha
// mudança 7). Cópia de `setes-api src/shared/auth/privilege-catalog.ts:336-496` (`privilegeCatalogProblems`) e das leituras de
// `assert-privilege-catalog.ts:24-47` @ 2f98087, com UMA diferença de regra: ter config ou campo NÃO exige mais o CONFIGURAR (D-AU29 — o par
// é derivado pela `vw_interface_privilege`). O CONFIGURAR registrado numa interface com config/campo vivo, que nada além disso exige, sai
// numa classe À PARTE (`configureDerived` — some na `AUTH.E2.P7.T10`), e o da engrenagem do app (`derivedBy`, D-AU39) cai nela também.
// Pura no cálculo; as leituras (`readCatalogFacts`) são só SELECT no central — `scripts/check-registry-catalog.ts` e o teste ao vivo.
import { central } from '../db/central'
import {
  ConsumedPrivilege, ReservedPrivilege, PrivilegeName, PRIVILEGE_ID, MENU_PRIVILEGE, CONFIGURE_PRIVILEGE, CONFIGURE_RULE_KEYS,
  INTERFACE_KEY_FORM, pairKey, canonicalKey, absentMarkHolds, registryRequires, privilegeNameById,
} from './registry-guard'

/** Tela (kind 'T', qualquer grupo): o menu a mostra só com VISUALIZAR — a REGRA do menu. */
export const isScreen = (kind: string | null | undefined): boolean => canonicalKey(kind ?? 'T') === 't'

/** Vínculo VIVO e ATIVO do catálogo — o MESMO predicado da `vw_user_access`. */
export interface CatalogPairRow { interfaceKey: string; privilegeId: number }
/** `tb_privilege` viva. */
export interface PrivilegeDefinitionRow { id: number; description: string | null }

export interface CatalogFacts {
  catalog: readonly CatalogPairRow[]
  privileges: readonly PrivilegeDefinitionRow[]
  /** Telas vivas (kind 'T', inclusive o grupo Super) — a REGRA do menu. */
  screens: readonly string[]
  /** Interfaces vivas com config ou campo vivo — NÃO exige o par (D-AU29); só classifica a sobra do CONFIGURAR. */
  configurable: readonly string[]
  /** Todas as `i18n_key` vivas (repetição e forma). */
  interfaceKeys?: readonly string[]
}

export interface RegistryCatalogProblems {
  /** Par OPERADO pelo código (fora ausente por decisão e derivado) sem vínculo vivo e ativo. */
  missing: { interface: string; privilege: PrivilegeName; id: number }[]
  /** Privilégio consumido sem linha viva, ou com descrição ≠ nome (exato — A-PV26). */
  misnamed: { privilege: PrivilegeName; id: number; description: string | null }[]
  /** OUTRA linha viva com o nome de um verbo do vocabulário (caixa e espaços das pontas não contam). */
  duplicateNames: { privilege: PrivilegeName; id: number; otherIds: number[] }[]
  /** Tela sem VISUALIZAR. */
  menuWithoutView: string[]
  /** Interface que tem o CONFIGURAR SEMPRE (`CONFIGURE_RULE_KEYS` — general-configs) sem o par. */
  configureMissing: string[]
  /** Par REGISTRADO que nada exige e que não é a classe à parte abaixo — promessa falsa na tela de permissões (D-PV51). */
  surplus: { interface: string; privilegeId: number; privilege: PrivilegeName | null; description: string | null }[]
  /** Reservado fora do catálogo. */
  reservedAbsent: { interface: string; privilege: PrivilegeName }[]
  /** Marcado `absentBy` mas presente no catálogo. */
  absentButPresent: { interface: string; privilege: PrivilegeName }[]
  duplicateKeys: string[]
  nonCanonicalKeys: string[]
  /**
   * CLASSE À PARTE (não é problema): CONFIGURAR registrado em interface com config/campo vivo que nada mais exige — derivado pela
   * `vw_interface_privilege` (D-AU29); o par da engrenagem (`derivedBy`, D-AU39) entra aqui. Sai do catálogo na `AUTH.E2.P7.T10`.
   */
  configureDerived: string[]
}

const exactName = (description: string | null, name: PrivilegeName): boolean => description === name
const collidesWith = (description: string | null, name: PrivilegeName): boolean =>
  description !== null && description.trim().toUpperCase() === name

/** As classes que REPROVAM (todas fora `configureDerived`). */
export const problemCount = (p: RegistryCatalogProblems): number =>
  p.missing.length + p.misnamed.length + p.duplicateNames.length + p.menuWithoutView.length + p.configureMissing.length +
  p.surplus.length + p.reservedAbsent.length + p.absentButPresent.length + p.duplicateKeys.length + p.nonCanonicalKeys.length

export function registryCatalogProblems(
  facts: CatalogFacts, consumed: readonly ConsumedPrivilege[], reserved: readonly ReservedPrivilege[],
): RegistryCatalogProblems {
  const list = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]).filter(x => x !== null && typeof x === 'object') : [])
  const catalog = list<CatalogPairRow>(facts.catalog)
  const present = new Set(catalog.map(r => pairKey(canonicalKey(r.interfaceKey), Number(r.privilegeId))))
  const rows = list<PrivilegeDefinitionRow>(facts.privileges)
    .map(p => ({ id: Number(p.id), description: p.description == null ? null : String(p.description) }))
  const byId = new Map(rows.map(p => [p.id, p.description]))
  const out: RegistryCatalogProblems = {
    missing: [], misnamed: [], duplicateNames: [], menuWithoutView: [], configureMissing: [], surplus: [], reservedAbsent: [],
    absentButPresent: [], duplicateKeys: [], nonCanonicalKeys: [], configureDerived: [],
  }
  const expected = new Set<string>()
  const absent = new Set<string>()

  const viewId = PRIVILEGE_ID[MENU_PRIVILEGE]
  for (const k of new Set((facts.screens ?? []).map(canonicalKey))) {
    expected.add(pairKey(k, viewId))
    if (!present.has(pairKey(k, viewId))) out.menuWithoutView.push(k)
  }
  // o CONFIGURAR de SEMPRE (general-configs, se viva) — a única regra do CONFIGURAR que sobra (D-AU29)
  const configureId = PRIVILEGE_ID[CONFIGURE_PRIVILEGE]
  const live = facts.interfaceKeys ? new Set(facts.interfaceKeys.map(canonicalKey)) : null
  for (const k of CONFIGURE_RULE_KEYS.map(canonicalKey).filter(x => live === null || live.has(x))) {
    expected.add(pairKey(k, configureId))
    if (!present.has(pairKey(k, configureId))) out.configureMissing.push(k)
  }
  for (const c of consumed) {
    const id = PRIVILEGE_ID[c.privilege]
    const key = pairKey(canonicalKey(c.interface), id)
    const has = present.has(key)
    if (absentMarkHolds(c)) { absent.add(key); if (has) out.absentButPresent.push({ interface: c.interface, privilege: c.privilege }); continue }
    if (!registryRequires(c)) continue                              // derivado (D-AU39): nem exigido nem esperado
    const ruleTold = expected.has(key)
    expected.add(key)
    if (!has && !ruleTold) out.missing.push({ interface: c.interface, privilege: c.privilege, id })
  }
  for (const r of reserved) {
    const key = pairKey(canonicalKey(r.interface), PRIVILEGE_ID[r.privilege])
    expected.add(key)
    if (!present.has(key)) out.reservedAbsent.push({ interface: r.interface, privilege: r.privilege })
  }
  const configurable = new Set((facts.configurable ?? []).map(canonicalKey))
  const seenSurplus = new Set<string>()
  for (const r of catalog) {
    const k = canonicalKey(r.interfaceKey)
    const id = Number(r.privilegeId)
    const key = pairKey(k, id)
    if (expected.has(key) || absent.has(key) || seenSurplus.has(key)) continue
    seenSurplus.add(key)
    if (id === configureId && configurable.has(k)) { out.configureDerived.push(k); continue }
    out.surplus.push({ interface: k, privilegeId: id, privilege: privilegeNameById(id), description: byId.get(id) ?? null })
  }
  out.surplus.sort((a, b) => a.interface.localeCompare(b.interface) || a.privilegeId - b.privilegeId)
  out.configureDerived.sort()

  const used = new Set<PrivilegeName>([MENU_PRIVILEGE, ...consumed.map(c => c.privilege)])
  if (CONFIGURE_RULE_KEYS.length) used.add(CONFIGURE_PRIVILEGE)
  for (const name of used) {
    const id = PRIVILEGE_ID[name]
    const description = byId.has(id) ? byId.get(id)! : null
    if (!exactName(description, name)) out.misnamed.push({ privilege: name, id, description })
  }
  for (const name of Object.keys(PRIVILEGE_ID) as PrivilegeName[]) {
    const id = PRIVILEGE_ID[name]
    const otherIds = rows.filter(r => r.id !== id && collidesWith(r.description, name)).map(r => r.id).sort((a, b) => a - b)
    if (otherIds.length) out.duplicateNames.push({ privilege: name, id, otherIds })
  }
  out.misnamed.sort((a, b) => a.id - b.id)
  out.menuWithoutView.sort()
  out.configureMissing.sort()

  const seen = new Map<string, number>()
  for (const raw of facts.interfaceKeys ?? []) {
    const k = String(raw)
    seen.set(canonicalKey(k), (seen.get(canonicalKey(k)) ?? 0) + 1)
    if (!INTERFACE_KEY_FORM.test(k)) out.nonCanonicalKeys.push(JSON.stringify(k))
  }
  out.duplicateKeys = [...seen].filter(([, n]) => n > 1).map(([k]) => k).sort()
  out.nonCanonicalKeys.sort()
  return out
}

/** Uma linha por classe — para o script e o teste ao vivo. */
export function registryCatalogLines(p: RegistryCatalogProblems): string[] {
  const pair = (k: string, n: PrivilegeName): string => `${k} × ${n} (${PRIVILEGE_ID[n]})`
  const out: string[] = []
  if (p.missing.length) out.push(`${p.missing.length} par(es) OPERADO(S) fora do catálogo: ${p.missing.map(m => pair(m.interface, m.privilege)).join(', ')}`)
  if (p.surplus.length) out.push(`${p.surplus.length} par(es) REGISTRADO(S) que nada exige: ` +
    p.surplus.map(s => `${s.interface} × ${s.privilege ?? s.description ?? '?'} (${s.privilegeId})`).join(', '))
  if (p.misnamed.length) out.push(`nome trocado: ${p.misnamed.map(m => `${m.id} = ${JSON.stringify(m.description)} (esperado ${m.privilege})`).join(', ')}`)
  if (p.duplicateNames.length) out.push(`nome repetido: ${p.duplicateNames.map(d => `${d.privilege} (${d.id}) também em ${d.otherIds.join('/')}`).join(', ')}`)
  if (p.menuWithoutView.length) out.push(`tela sem VISUALIZAR: ${p.menuWithoutView.join(', ')}`)
  if (p.configureMissing.length) out.push(`sem o CONFIGURAR de sempre: ${p.configureMissing.join(', ')}`)
  if (p.reservedAbsent.length) out.push(`reservado fora do catálogo: ${p.reservedAbsent.map(r => pair(r.interface, r.privilege)).join(', ')}`)
  if (p.absentButPresent.length) out.push(`"ausente por decisão" presente: ${p.absentButPresent.map(r => pair(r.interface, r.privilege)).join(', ')}`)
  if (p.duplicateKeys.length) out.push(`i18n_key repetida: ${p.duplicateKeys.join(', ')}`)
  if (p.nonCanonicalKeys.length) out.push(`i18n_key fora da forma (D-PV42): ${p.nonCanonicalKeys.join(', ')}`)
  return out
}

/** O que a leitura precisa: um `query` do mysql2 (pool ou conexão). */
export interface CatalogQueryable { query: (sql: string) => Promise<unknown> }

/** As leituras do central (só SELECT; as colunas da lista `CENTRAL_READS`). */
export async function readCatalogFacts(q: CatalogQueryable, C: string = central()): Promise<CatalogFacts> {
  const rowsOf = async (sql: string): Promise<any[]> => {
    const r = await q.query(sql) as unknown[]
    return Array.isArray(r) && Array.isArray(r[0]) ? r[0] as any[] : []
  }
  const keys = (rs: any[]): string[] => rs.map(r => String(r.k))
  const [catalog, privileges, screens, configurable, interfaceKeys] = await Promise.all([
    rowsOf(`SELECT i.i18n_key AS interfaceKey, ihp.tb_privilege_id AS privilegeId
      FROM ${C}.tb_interface_has_privilege ihp
      INNER JOIN ${C}.tb_interface i ON (i.id = ihp.tb_interface_id AND i.deleted = 'N')
      INNER JOIN ${C}.tb_privilege p ON (p.id = ihp.tb_privilege_id AND p.deleted = 'N')
      WHERE ihp.active = 'S' AND ihp.deleted = 'N'`),
    rowsOf(`SELECT id, description FROM ${C}.tb_privilege WHERE deleted = 'N'`),
    rowsOf(`SELECT i.i18n_key AS k FROM ${C}.tb_interface i WHERE i.deleted = 'N' AND i.kind = 'T' AND i.i18n_key IS NOT NULL`),
    rowsOf(`SELECT i.i18n_key AS k FROM ${C}.tb_interface i
      WHERE i.deleted = 'N' AND i.i18n_key IS NOT NULL
        AND (EXISTS (SELECT 1 FROM ${C}.tb_interface_has_config c WHERE c.tb_interface_id = i.id AND c.deleted = 'N')
          OR EXISTS (SELECT 1 FROM ${C}.tb_interface_has_field f WHERE f.tb_interface_id = i.id AND f.deleted = 'N'))`),
    rowsOf(`SELECT i.i18n_key AS k FROM ${C}.tb_interface i WHERE i.deleted = 'N' AND i.i18n_key IS NOT NULL`),
  ])
  return {
    catalog: catalog.map(r => ({ interfaceKey: String(r.interfaceKey), privilegeId: Number(r.privilegeId) })),
    privileges: privileges.map(r => ({ id: Number(r.id), description: r.description == null ? null : String(r.description) })),
    screens: keys(screens), configurable: keys(configurable), interfaceKeys: keys(interfaceKeys),
  }
}
