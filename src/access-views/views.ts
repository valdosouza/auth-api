// Monta os comandos das views do veredito a partir do TEXTO (`./text`) — auth-api:AUTH.E2.P5 (D-AU35, D-AU36). Os nomes vão INTERPOLADOS
// (são identificadores): só passam pelos validadores ÚNICOS da casa — `assertCentralDbName` (`src/db/central.ts`) e `assertAuthDbName`
// (`src/db/config.ts`) —, o schema de cliente pelo `isTenantSchema` (`src/db/tenant-schema.ts`) e a conta DEFINER pela forma abaixo.
import { assertCentralDbName } from '../db/central'
import { assertAuthDbName } from '../db/config'
import { isTenantSchema } from '../db/tenant-schema'
import { VW_INTERFACE_CATALOG, VW_INTERFACE_PRIVILEGE, VW_USER_ACCESS, VW_USER_LINK, VW_USER_REACH } from './text'

export * from './text'

/** O comando que abre cada lista: os literais `COLLATE utf8mb4_bin` exigem a conexão em utf8mb4 (cabeçalho da 075). */
export const SET_NAMES = 'SET NAMES utf8mb4'

/** A etapa do CENTRAL: `additive` = só a `vw_interface_privilege` (D-AU36); `window` = o resto do central (D-AU35). */
export type CentralStage = 'additive' | 'window'

export interface CentralViewNames {
  central: string
  /** O banco da auth-api — só a etapa `window` o usa (a `vw_user_link` lê a credencial). */
  auth?: string
  /** `'conta'@'host'` — a conta DEFINER (a de migração, que roda o ato; conclusão da ficha do P5). Omitida: a conta que executa. */
  definer?: string
  stage: CentralStage
}

/** Conta DEFINER: `'usuario'@'host'`, só letras, dígitos, `_`, `.`, `%`, `-` (nunca aspas, crase ou espaço). */
export const DEFINER_RE = /^'[A-Za-z0-9_.-]{1,32}'@'[A-Za-z0-9_.%-]{1,255}'$/

export function assertDefiner(definer: string): string {
  const d = String(definer ?? '')
  if (!DEFINER_RE.test(d)) throw new Error(`DEFINER inválido: '${d || 'vazio'}' — use 'conta'@'host'`)
  return d
}

function definerClause(definer?: string): string {
  return definer === undefined ? '' : `DEFINER = ${assertDefiner(definer)} `
}

function fill(text: string, map: Record<string, string>): string {
  let out = text
  for (const [marker, value] of Object.entries(map)) out = out.split(marker).join(value)
  if (/__[A-Z]+__/.test(out)) throw new Error('marcador sem valor no texto das views')
  return out
}

/** Os comandos do CENTRAL, na ordem de dependência. `additive`: só a view do par (a `vw_interface_catalog` já existe — `sql/70`). */
export function centralViewStatements(n: CentralViewNames): string[] {
  const central = assertCentralDbName(n.central)
  const def = definerClause(n.definer)
  if (n.stage === 'additive') {
    return [SET_NAMES, fill(VW_INTERFACE_PRIVILEGE, { __DEFINER__: def, __CENTRAL__: central })]
  }
  if (n.stage !== 'window') throw new Error(`etapa inválida: ${String(n.stage)}`)
  if (n.auth === undefined) throw new Error('a etapa window exige o banco da auth-api (a vw_user_link lê a credencial)')
  const auth = assertAuthDbName(n.auth)
  return [
    SET_NAMES,
    fill(VW_INTERFACE_CATALOG, { __DEFINER__: def, __CENTRAL__: central }),
    fill(VW_USER_LINK, { __DEFINER__: def, __CENTRAL__: central, __AUTH__: auth }),
    fill(VW_INTERFACE_PRIVILEGE, { __DEFINER__: def, __CENTRAL__: central }),
  ]
}

export interface TenantViewNames {
  central: string
  /** O schema de cliente. Omitido: sem qualificador — a migration do setes-api roda DENTRO do schema (como a 075/076). */
  tenant?: string
  definer?: string
}

/** Os comandos por SCHEMA DE CLIENTE, na ordem de dependência (o alcance antes do acesso). */
export function tenantViewStatements(n: TenantViewNames): string[] {
  const central = assertCentralDbName(n.central)
  let t = ''
  if (n.tenant !== undefined) {
    if (!isTenantSchema(n.tenant)) throw new Error(`schema de cliente inválido: ${n.tenant}`)
    t = `\`${n.tenant}\`.`
  }
  const def = definerClause(n.definer)
  return [
    SET_NAMES,
    fill(VW_USER_REACH, { __DEFINER__: def, __CENTRAL__: central, __T__: t }),
    fill(VW_USER_ACCESS, { __DEFINER__: def, __CENTRAL__: central, __T__: t }),
  ]
}
