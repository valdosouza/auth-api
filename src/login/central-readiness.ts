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
  // auth-api:AUTH.E2.P5 (D-AU29, D-AU36): o par que EXISTE (registrado ou CONFIGURAR derivado) — a tela de permissões e a validação do salvar.
  // A view nasce pela etapa ADITIVA do aplicador do central (`scripts/access-views.ts --stage additive`): sem ela a auth-api não sobe.
  vw_interface_privilege:  ['tb_interface_id', 'interface_key', 'tb_privilege_id', 'privilege'],
  tb_entity:               ['id', 'nick_trade', 'name_company'],
  tb_institution:          ['id', 'schema_name', 'active', 'deleted'],
  tb_user:                 ['id', 'active', 'deleted', 'created_at'],
  // D-AU33 (mudança 9): só a amarra do ator virgem lê a cadeia de cadastro (o e-mail do grupo LOGIN)
  tb_entity_has_mailing:   ['tb_entity_id', 'tb_mailing_id', 'tb_mailing_group_id', 'deleted'],
  tb_mailing:              ['id', 'email', 'deleted'],
  tb_institution_has_user: ['tb_institution_id', 'tb_user_id', 'kind', 'active', 'deleted', 'invited_at', 'accepted_at', 'invite_withdrawn_at'],
  // auth-api:AUTH.E2.P4 — o adaptador do motor de campos (mudança 5), a lista paginada (`page_size` e a zona) e o REGISTRO (mudança 6)
  // auth-api:AUTH.E4.P1 (PM-33): a marca "tela só da Setes" (`vendor_only` 'S'/'N', script central 89) — o registro grava, a licença lê
  tb_interface:            ['id', 'group_default', 'i18n_key', 'description', 'kind', 'vendor_only', 'position', 'deleted'],
  tb_interface_has_field:  ['tb_interface_id', 'field_name', 'table_name', 'kind', 'required', 'deleted'],
  tb_interface_has_config: ['tb_interface_id', 'name', 'description', 'kind', 'options', 'default_content', 'scope', 'deleted'],
  tb_interface_has_privilege: ['tb_interface_id', 'tb_privilege_id', 'active', 'deleted'],
  tb_privilege:            ['id', 'description', 'deleted'],
})

/**
 * Uma escrita central por coluna: o que o `INSERT` grava e o que o `UPDATE` muda. O código não usa `INSERT … ON DUPLICATE KEY UPDATE` (a cerca
 * `central-sql-fence` o proíbe): em 2026-12-25 o MariaDB o recusou por falta de UPDATE em `tb_interface_id`, coluna sem UPDATE no GRANT.
 */
export interface CentralWrite { readonly insert: readonly string[]; readonly update: readonly string[] }

/**
 * As escritas em `setes_central` (auth-api:AUTH.E2.P4 — a fonte do GRANT de INSERT e UPDATE por coluna): o REGISTRO (as 3 tabelas) e o
 * VÍNCULO. Nunca DELETE (soft delete), nunca `tb_user` (o ator é do setes-api). O aceite do convite pelo login (D-UC12/D-UC19) é o UPDATE
 * do vínculo.
 */
export const CENTRAL_WRITES: Readonly<Record<string, CentralWrite>> = Object.freeze({
  // mudança 9: o vínculo e o convite (D-AU4) — o aceite do login (D-UC12/D-UC19) usa só active/accepted_at/updated_at
  tb_institution_has_user: {
    insert: ['tb_institution_id', 'tb_user_id', 'kind', 'active', 'created_at', 'updated_at', 'deleted', 'tb_user_inviter_id', 'invited_at', 'accepted_at'],
    update: ['kind', 'active', 'deleted', 'tb_user_inviter_id', 'invited_at', 'accepted_at', 'invite_withdrawn_at', 'updated_at'],
  },
  tb_privilege: {
    insert: ['id', 'description', 'created_at', 'updated_at'],
    update: ['description', 'deleted', 'updated_at'],
  },
  tb_interface: {
    insert: ['id', 'group_default', 'i18n_key', 'description', 'kind', 'vendor_only', 'position', 'created_at', 'updated_at'],
    update: ['group_default', 'i18n_key', 'description', 'kind', 'vendor_only', 'position', 'deleted', 'updated_at'],
  },
  tb_interface_has_privilege: {
    insert: ['tb_interface_id', 'tb_privilege_id', 'active', 'created_at', 'updated_at', 'deleted'],
    update: ['active', 'deleted', 'updated_at'],
  },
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
        + `(colunas: ${columns.join(', ')}), o script sql/70 (vw_user_link) e a etapa aditiva das views (scripts/access-views.ts) ANTES de subir`)
    }
  }
  return `${centralDb()}: ${Object.keys(CENTRAL_READS).length} tabelas/views legíveis`
}
