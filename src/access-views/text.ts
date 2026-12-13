// O TEXTO das views do veredito — auth-api:AUTH.E2.P5 (D-AU3, D-AU29, D-AU35, D-AU36). A auth-api é a DONA deste texto; quem o aplica:
//   - no CENTRAL: o aplicador `scripts/access-views.ts` (etapa ADITIVA antes da janela — só a `vw_interface_privilege`, D-AU36; o resto no
//     ato da janela, `AUTH.E2.P7.T10`, D-AU35);
//   - em cada SCHEMA DE CLIENTE: a migration do setes-api, lendo este texto do pacote (`auth-api/access-views`, `setes-api:AUTH.E7.P2.T6`).
// Origens: `D:\Analise\Gestao2027\sql\70_user_access_central_views.sql` (`vw_user_link`, `vw_interface_catalog`) e `setes-api
// src/migrations/sql/075_user_access_views.sql` + `076_user_privilege_by_institution.sql` (`vw_user_reach`, `vw_user_access`) @ 2f98087.
// Diferenças, todas decididas:
//   - `vw_user_link`: a credencial VIVA vem do banco da auth-api (D-AU3 "credencial viva"; D-AU5) e o `password_set_at` é o DELA (D-EA7 —
//     o fato ao lado do hash), não mais o de `setes_central.tb_user` (achado de 2026-11-15 do P2/P3). Sem credencial viva = sem linha.
//   - `vw_interface_privilege` (NOVA, parecer do guardião de 2026-12-13): o par que EXISTE — registrado vivo OU o CONFIGURAR DERIVADO de
//     config ou campo vivo (D-AU29). É a regra ÚNICA: a `vw_user_access` e a tela de permissões leem daqui. Sem coluna de origem (presença
//     = existe, D-AU3). Montada sobre a `vw_interface_catalog` (cada predicado uma vez).
//   - `vw_user_access`: o par sai da `vw_interface_privilege` em vez de `tb_interface_has_privilege` + `tb_privilege`; mesmas colunas, mesma
//     ordem (o contrato dos leitores — `fiscal-api src/access/access.ts`).
// FUNDÍVEL (PADROES §11 regra 3 + cabeçalho da 075): um SELECT por view, sem UNION/DISTINCT/GROUP BY/LIMIT nem subconsulta no SELECT — o OU
// do derivado mora no WHERE com EXISTS. Coluna de literal com `COLLATE utf8mb4_bin`. O aplicador roda com `SET NAMES utf8mb4` antes.
// Marcadores: `__CENTRAL__` (banco central), `__AUTH__` (banco da auth-api), `__T__` (qualificador do schema de cliente: vazio na migration,
// que roda DENTRO do schema; "`schema`." nas cópias da suíte), `__DEFINER__` (vazio ou "DEFINER = 'conta'@'host' ").
// Os literais `1` (a institution da Setes), a lista delegável e o `11` (CONFIGURAR) têm cerca contra as constantes do código
// (`src/__tests__/access-views.test.ts`).

/** A institution da Setes (= `SETES_INSTITUTION_ID` de `src/http/guards.ts`; cerca). */
export const VIEW_SETES_INSTITUTION_ID = 1
/** As telas do grupo Super DELEGÁVEIS (= `DELEGABLE_SUPER_INTERFACES` de `src/user-privilege/user-privilege.ts`; cerca). */
export const VIEW_DELEGABLE_KEYS: readonly string[] = Object.freeze(['institution-interfaces'])
/** O id do privilégio CONFIGURAR (= `PRIVILEGE_ID.CONFIGURAR` de `src/registry/registry-guard.ts`; cerca). */
export const VIEW_CONFIGURE_PRIVILEGE_ID = 11

const DELEGABLE_SQL = VIEW_DELEGABLE_KEYS.map(k => `'${k}'`).join(', ')

// O DESEMPENHO (T2, D-AU8; medida da mudança 5 da ficha): com o volume da A1, o otimizador do MariaDB 10.4 juntava a 2ª instância do
// catálogo e o par por BLOCO (BNL, ~112 mil comparações com as expressões CASE/COLLATE) — o `accessRows` do admin ia de 3,6 ms (076) a
// 30 ms. `FORCE INDEX (PRIMARY)` no `tb_interface` do catálogo e no `tb_interface_has_privilege` do par devolve a busca pela chave
// (`eq_ref`): 4,3 ms, as mesmas linhas, a view segue FUNDÍVEL (a dica de índice não materializa). A dica vale onde a view é fundida.
export const VW_INTERFACE_CATALOG = `CREATE OR REPLACE __DEFINER__SQL SECURITY DEFINER VIEW \`__CENTRAL__\`.\`vw_interface_catalog\` AS
SELECT i.\`id\` AS \`tb_interface_id\`,
       i.\`i18n_key\` COLLATE utf8mb4_bin AS \`interface_key\`,
       (CASE WHEN i.\`i18n_key\` COLLATE utf8mb4_bin IN (${DELEGABLE_SQL})
             THEN 'S' ELSE 'N' END) COLLATE utf8mb4_bin AS \`delegable\`
  FROM \`__CENTRAL__\`.\`tb_interface\` i FORCE INDEX (PRIMARY)
 WHERE i.\`deleted\` = 'N'
   AND CHAR_LENGTH(i.\`i18n_key\`) = CHAR_LENGTH(RTRIM(i.\`i18n_key\`))`

export const VW_USER_LINK = `CREATE OR REPLACE __DEFINER__SQL SECURITY DEFINER VIEW \`__CENTRAL__\`.\`vw_user_link\` AS
SELECT ihu.\`tb_user_id\`,
       ihu.\`tb_institution_id\`,
       i.\`schema_name\`,
       c.\`password_set_at\`,
       (CASE
          WHEN CHAR_LENGTH(ihu.\`kind\`) = CHAR_LENGTH(RTRIM(ihu.\`kind\`)) AND ihu.\`kind\` COLLATE utf8mb4_bin = 'super'
               AND ihu.\`tb_institution_id\` = ${VIEW_SETES_INSTITUTION_ID} THEN 'super'
          WHEN CHAR_LENGTH(ihu.\`kind\`) = CHAR_LENGTH(RTRIM(ihu.\`kind\`)) AND ihu.\`kind\` COLLATE utf8mb4_bin = 'admin' THEN 'admin'
          ELSE 'user'
        END) COLLATE utf8mb4_bin AS \`profile\`,
       (CASE WHEN ihu.\`tb_institution_id\` = ${VIEW_SETES_INSTITUTION_ID} THEN 'S' ELSE 'N' END) COLLATE utf8mb4_bin AS \`vendor\`
  FROM \`__CENTRAL__\`.\`tb_institution_has_user\` ihu
  JOIN \`__CENTRAL__\`.\`tb_user\` u ON u.\`id\` = ihu.\`tb_user_id\` AND u.\`active\` = 'S' AND u.\`deleted\` = 'N'
  JOIN \`__AUTH__\`.\`tb_user_credential\` c ON c.\`tb_user_id\` = ihu.\`tb_user_id\` AND c.\`deleted\` = 'N'
  JOIN \`__CENTRAL__\`.\`tb_institution\` i ON i.\`id\` = ihu.\`tb_institution_id\` AND i.\`active\` = 'S' AND i.\`deleted\` = 'N'
 WHERE ihu.\`active\` = 'S' AND ihu.\`deleted\` = 'N'`

export const VW_INTERFACE_PRIVILEGE = `CREATE OR REPLACE __DEFINER__SQL SECURITY DEFINER VIEW \`__CENTRAL__\`.\`vw_interface_privilege\` AS
SELECT c.\`tb_interface_id\`,
       c.\`interface_key\`,
       p.\`id\` AS \`tb_privilege_id\`,
       p.\`description\` COLLATE utf8mb4_bin AS \`privilege\`
  FROM \`__CENTRAL__\`.\`vw_interface_catalog\` c
  JOIN \`__CENTRAL__\`.\`tb_privilege\` p
    ON p.\`deleted\` = 'N' AND CHAR_LENGTH(p.\`description\`) = CHAR_LENGTH(RTRIM(p.\`description\`))
  LEFT JOIN \`__CENTRAL__\`.\`tb_interface_has_privilege\` ihp FORCE INDEX (PRIMARY)
    ON ihp.\`tb_interface_id\` = c.\`tb_interface_id\` AND ihp.\`tb_privilege_id\` = p.\`id\`
   AND ihp.\`active\` = 'S' AND ihp.\`deleted\` = 'N'
 WHERE ihp.\`tb_interface_id\` IS NOT NULL
    OR (p.\`id\` = ${VIEW_CONFIGURE_PRIVILEGE_ID} AND p.\`description\` COLLATE utf8mb4_bin = 'CONFIGURAR'
        AND (EXISTS (SELECT 1 FROM \`__CENTRAL__\`.\`tb_interface_has_config\` hc
                      WHERE hc.\`tb_interface_id\` = c.\`tb_interface_id\` AND hc.\`deleted\` = 'N')
          OR EXISTS (SELECT 1 FROM \`__CENTRAL__\`.\`tb_interface_has_field\` hf
                      WHERE hf.\`tb_interface_id\` = c.\`tb_interface_id\` AND hf.\`deleted\` = 'N')))`

export const VW_USER_REACH = `CREATE OR REPLACE __DEFINER__SQL SECURITY DEFINER VIEW __T__\`vw_user_reach\` AS
SELECT l.\`tb_user_id\`,
       l.\`tb_institution_id\`,
       c.\`tb_interface_id\`,
       c.\`interface_key\`,
       l.\`profile\`,
       c.\`delegable\`
  FROM \`__CENTRAL__\`.\`vw_user_link\` l
 CROSS JOIN \`__CENTRAL__\`.\`vw_interface_catalog\` c
  LEFT JOIN __T__\`tb_institution_has_interface\` ihi
    ON ihi.\`tb_institution_id\` = l.\`tb_institution_id\`
   AND ihi.\`tb_interface_id\` = c.\`tb_interface_id\`
   AND ihi.\`active\` = 'S' AND ihi.\`deleted\` = 'N'
 WHERE l.\`profile\` = 'super'
    OR (c.\`delegable\` = 'S' AND l.\`vendor\` = 'S')
    OR (c.\`delegable\` = 'N' AND ihi.\`tb_interface_id\` IS NOT NULL)`

export const VW_USER_ACCESS = `CREATE OR REPLACE __DEFINER__SQL SECURITY DEFINER VIEW __T__\`vw_user_access\` AS
SELECT r.\`tb_user_id\`,
       r.\`tb_institution_id\`,
       r.\`tb_interface_id\`,
       r.\`interface_key\`,
       v.\`tb_privilege_id\`,
       v.\`privilege\`,
       r.\`profile\`,
       r.\`delegable\`
  FROM __T__\`vw_user_reach\` r
  JOIN \`__CENTRAL__\`.\`vw_interface_privilege\` v
    ON v.\`tb_interface_id\` = r.\`tb_interface_id\`
  LEFT JOIN __T__\`tb_user_has_privilege\` g
    ON g.\`tb_user_id\` = r.\`tb_user_id\`
   AND g.\`tb_institution_id\` = r.\`tb_institution_id\`
   AND g.\`tb_interface_id\` = v.\`tb_interface_id\`
   AND g.\`tb_privilege_id\` = v.\`tb_privilege_id\`
   AND g.\`active\` = 'S' AND g.\`deleted\` = 'N'
 WHERE r.\`profile\` = 'super'
    OR (r.\`profile\` = 'admin' AND r.\`delegable\` = 'N')
    OR g.\`tb_user_id\` IS NOT NULL`

/** As colunas de cada view, na ordem — o CONTRATO dos leitores (o núcleo, o setes-api, a auth-api). */
export const VIEW_COLUMNS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  vw_interface_catalog:   ['tb_interface_id', 'interface_key', 'delegable'],
  vw_user_link:           ['tb_user_id', 'tb_institution_id', 'schema_name', 'password_set_at', 'profile', 'vendor'],
  vw_interface_privilege: ['tb_interface_id', 'interface_key', 'tb_privilege_id', 'privilege'],
  vw_user_reach:          ['tb_user_id', 'tb_institution_id', 'tb_interface_id', 'interface_key', 'profile', 'delegable'],
  vw_user_access:         ['tb_user_id', 'tb_institution_id', 'tb_interface_id', 'interface_key', 'tb_privilege_id', 'privilege', 'profile', 'delegable'],
})
