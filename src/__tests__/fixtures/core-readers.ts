// CÓPIA CITADA do SQL dos leitores do núcleo — `fiscal-api` afbe0ca (v6.3.0) `src/access/access.ts` — o CONTRATO que o texto das views
// da auth-api tem de servir (auth-api:AUTH.E2.P5, T1 "lida viva pelas APIs da instância"). O teste não lê a pasta irmã (PADROES §11 regra
// 17): o texto vem copiado; `__CENTRAL__` troca `setes_central` pela cópia descartável e `__S__` é o schema de cliente.
//   sessionOf      :92-96      accessVerdict :163-166     reachableKeys :179-182
//   licensedKeys   :212-219    grantedKeys   :231-234     accessRows    :248-252
export const CORE_READERS = Object.freeze({
  sessionOf: `SELECT profile, vendor FROM __CENTRAL__.vw_user_link
        WHERE tb_user_id = ? AND tb_institution_id = ? AND schema_name = ?
          AND (password_set_at IS NULL OR password_set_at <= ?) LIMIT 2`,
  accessVerdict: `SELECT 1 FROM \`__S__\`.vw_user_access
      WHERE tb_user_id = ? AND tb_institution_id = ? AND interface_key IN (?) AND privilege = ? LIMIT 1`,
  reachableKeys: `SELECT interface_key AS k FROM \`__S__\`.vw_user_reach
      WHERE tb_user_id = ? AND tb_institution_id = ? AND interface_key IN (?)`,
  licensedKeys: `SELECT c.interface_key AS k
       FROM __CENTRAL__.tb_institution i
       JOIN __CENTRAL__.vw_interface_catalog c ON c.delegable = 'N'
       JOIN \`__S__\`.tb_institution_has_interface ihi
         ON ihi.tb_institution_id = i.id AND ihi.tb_interface_id = c.tb_interface_id AND ihi.active = 'S' AND ihi.deleted = 'N'
      WHERE i.id = ? AND i.schema_name = ? AND i.active = 'S' AND i.deleted = 'N' AND c.interface_key IN (?)`,
  grantedKeys: `SELECT interface_key AS k FROM \`__S__\`.vw_user_access
      WHERE tb_user_id = ? AND tb_institution_id = ? AND interface_key IN (?) AND privilege = ?`,
  accessRows: `SELECT tb_interface_id AS interfaceId, interface_key AS interfaceKey, privilege
       FROM \`__S__\`.vw_user_access
      WHERE tb_user_id = ? AND tb_institution_id = ?`,
})

/** As colunas que cada leitor do núcleo lê de cada view (a cópia acima, à mão — conferida pelo teste contra `VIEW_COLUMNS`). */
export const CORE_READ_COLUMNS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  vw_user_link:         ['profile', 'vendor', 'tb_user_id', 'tb_institution_id', 'schema_name', 'password_set_at'],
  vw_user_access:       ['tb_user_id', 'tb_institution_id', 'interface_key', 'privilege', 'tb_interface_id'],
  vw_user_reach:        ['interface_key', 'tb_user_id', 'tb_institution_id'],
  vw_interface_catalog: ['interface_key', 'delegable', 'tb_interface_id'],
})

/** O SQL de um leitor com os nomes trocados (só identificadores já validados pela suíte). */
export function coreReader(name: keyof typeof CORE_READERS, central: string, schema: string): string {
  return CORE_READERS[name].split('__CENTRAL__').join(`\`${central}\``).split('__S__').join(schema)
}
