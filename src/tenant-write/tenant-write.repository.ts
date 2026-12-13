// Os ESCRITORES nos schemas de cliente (auth-api:AUTH.E2.P4, mudança 7; D-AU26): a auth-api não escreve direto em `setes_*` — só CHAMA as
// procedures da conta-dona (`ops/tenant-writers.sql`). Repositório de escritor da cerca `access-write-fence.test.ts`: recebe a conexão de
// `withAccessWrite` (a procedure lê o fato por leitura simples; a trava é desta transação), nunca abre a sua.
// O schema passa pelo validador ÚNICO aqui e de novo dentro da procedure; as listas vão como texto `n,n,…` (≤ 2000), conferidas dos dois lados.
import type { Queryable } from '../db/connection'
import { assertTenantSchema } from '../db/tenant-schema'

const MAX_LIST = 2000

/** A lista de ids como a procedure a recebe — inteiros positivos, sem repetição, ≤ 2000 caracteres. */
export function idListText(ids: readonly number[]): string {
  for (const id of ids) if (!Number.isSafeInteger(id) || id <= 0) throw new Error(`id inválido na lista: ${id}`)
  const text = [...new Set(ids)].join(',')
  if (text.length > MAX_LIST) throw new Error(`lista de ids longa demais (${text.length} > ${MAX_LIST})`)
  return text
}

/** A linha da licença TRAVADA até o fim da transação (`FOR UPDATE` como DEFINER); `null` = não existe. */
export async function lockLicense(
  conn: Queryable, schemaName: string, institutionId: number, interfaceId: number,
): Promise<{ active: string; deleted: string } | null> {
  const [result] = await conn.query<any[]>('CALL sp_license_lock(?, ?, ?)', [assertTenantSchema(schemaName), institutionId, interfaceId])
  const rows = (result as any[])[0] as any[]
  return rows?.[0] ? { active: String(rows[0].active), deleted: String(rows[0].deleted) } : null
}

/** Uma marca da licença: concede (`true`) ou revoga soft (`false`). */
export async function upsertLicense(
  conn: Queryable, schemaName: string, institutionId: number, interfaceId: number, linked: boolean,
): Promise<void> {
  await conn.query('CALL sp_license_upsert(?, ?, ?, ?)', [assertTenantSchema(schemaName), institutionId, interfaceId, linked ? 'S' : 'N'])
}

/** As licenças que FALTAM (só cria; a existente — viva, revogada ou apagada — não muda). Devolve quantas nasceram. */
export async function insertMissingLicenses(
  conn: Queryable, schemaName: string, institutionId: number, interfaceIds: readonly number[],
): Promise<number> {
  const [result] = await conn.query<any[]>('CALL sp_license_insert_missing(?, ?, ?)',
    [assertTenantSchema(schemaName), institutionId, idListText(interfaceIds)])
  return Number(((result as any[])[0] as any[])?.[0]?.created ?? 0)
}

/** A concessão de UMA interface: a lista inteira é a autoridade (concede a lista, desliga as demais; vazia desliga tudo). */
export async function setUserPrivileges(
  conn: Queryable, schemaName: string, institutionId: number, userId: number, interfaceId: number, privilegeIds: readonly number[],
): Promise<void> {
  await conn.query('CALL sp_user_privilege_set(?, ?, ?, ?, ?)',
    [assertTenantSchema(schemaName), institutionId, userId, interfaceId, idListText(privilegeIds)])
}
