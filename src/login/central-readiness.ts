import type { Pool } from 'mysql2/promise'
import { central, centralDb } from '../db/central'

/**
 * O que a auth-api LÊ e ESCREVE no banco central (`setes_central`) — auth-api:AUTH.E2.P3, regra 2 da ficha. A lista é a FONTE do GRANT por
 * coluna (`ops/grants.sql` §2b) e das cercas `central-sql-fence.test.ts` (o SQL do código ⊂ esta lista) e `central-grant-fence.test.ts`
 * (esta lista ⊂ o GRANT) — molde D-AU12. Nunca `tb_user.password`/`activation_key`/`password_set_at` (a auth-api não lê nem escreve a senha antiga — D-AU14) nem as filhas
 * antigas (`setes_central.tb_user_password_reset*`, `tb_user_login_*`).
 */
export const CENTRAL_READS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  vw_user_link:            ['tb_user_id', 'tb_institution_id', 'schema_name', 'password_set_at', 'profile', 'vendor'],
  tb_entity:               ['id', 'nick_trade'],
  tb_user:                 ['id', 'active', 'deleted'],
  tb_institution_has_user: ['tb_institution_id', 'tb_user_id', 'kind', 'active', 'deleted', 'invited_at', 'accepted_at', 'invite_withdrawn_at'],
})

/** A ÚNICA escrita em `setes_central`: o ACEITE do convite pelo login do titular (D-UC12/D-UC19). */
export const CENTRAL_WRITES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  tb_institution_has_user: ['active', 'accepted_at', 'updated_at'],
})

/**
 * Boot: cada tabela/coluna central que o login lê responde (com o GRANT do serviço). Sem ela a 1ª requisição viraria 500 — a auth-api NÃO
 * sobe. A escrita do aceite não é exercida aqui (seria escrita no boot); o GRANT de UPDATE é conferido pela suíte `test:grants` do P7.
 */
export async function assertCentralReadable(pool: Pick<Pool, 'query'>): Promise<string> {
  const C = central()
  for (const [table, columns] of Object.entries(CENTRAL_READS)) {
    try {
      await pool.query(`SELECT ${columns.join(', ')} FROM ${C}.${table} LIMIT 0`)
    } catch (err) {
      const e = err as { code?: unknown; errno?: unknown }
      throw new Error(`${centralDb()}.${table} ilegível (${String(e?.code ?? e?.errno ?? 'erro')}) — aplique o GRANT de leitura da auth-api `
        + `(colunas: ${columns.join(', ')}) e o script sql/70 (vw_user_link) ANTES de subir`)
    }
  }
  return `${centralDb()}: ${Object.keys(CENTRAL_READS).length} tabelas/views legíveis`
}
