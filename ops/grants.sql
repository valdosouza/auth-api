-- Permissões MySQL da auth-api (auth-api:AUTH.E2.P1.T2; D-AU4, D-AU7; PADROES_BANCO §11 regra 5) — rodar com um usuário
-- ADMINISTRATIVO na instância única do produto, UMA vez por ambiente. Substitua a senha (nunca versione a real). Idempotente.
--
-- GRANT MÍNIMO deste passo: o usuário `auth_api` manda SÓ no banco dele. Nada em `setes_central`, nos schemas de cliente
-- (`setes_*`), no `fiscal_api` nem em outro banco. O que a A2 precisar a mais entra no passo que precisar, com a sua prova:
--   - AUTH.E2.P2: SELECT nas colunas da credencial em `setes_central.tb_user` (a migração da credencial);
--   - AUTH.E2.P4: escrita no registro e nas concessões (o setes-api perde a dele no mesmo passo).
CREATE USER IF NOT EXISTS 'auth_api'@'%' IDENTIFIED BY '<SENHA_AUTH_API>';

-- 1. auth-api:AUTH.E2.P7.T7 (D-AU50 (1)): a conta do SERVIÇO no banco da casa só lê, grava e chama as procedures (as da D-AU26) — sem
--    DDL nem TRIGGER; quem cria o banco, aplica as migrations e sonda os gatilhos é a conta de MIGRAÇÃO (§1b). Até a janela da A2 a
--    `auth_api` do dev tem ALL aqui (o texto anterior desta linha); na janela (ficha do P7, B5), DEPOIS do 1º boot com a conta de
--    migração (a 004 refaz os gatilhos com ela como DEFINER — sem isso o REVOKE derrubaria o boot), o ATO DA JANELA aplica
--    (`scripts/window-act.ts` (b); o texto é o das constantes de `src/ops/window-act.ts`, cerca `src/__tests__/window-act.test.ts`):
--      REVOKE ALL PRIVILEGES ON `auth_api`.* FROM 'auth_api'@'%';
--    e então esta linha. Num ambiente novo (produção), só esta linha.
GRANT SELECT, INSERT, UPDATE, DELETE, EXECUTE ON `auth_api`.* TO 'auth_api'@'%';

-- 1b. auth-api:AUTH.E2.P7.T7 (D-AU50 (2)): a conta de MIGRAÇÃO da auth-api — o boot abre um pool com ela (`AUTH_DB_MIGRATION_USER`/
--     `AUTH_DB_MIGRATION_PASSWORD`; sem ela, ou igual ao `DB_USER`, a auth-api não sobe — `src/db/migration-account.ts`), aplica as
--     migrations, sonda os gatilhos do fato (o `information_schema.TRIGGERS` pede TRIGGER) e o fecha antes das estruturais. É também a
--     conta do ato da credencial (`scripts/migrate-credentials.ts`) e da gravação do fato da janela, e a ÚNICA na lista positiva dos
--     gatilhos da 004 (o carimbo da credencial e o fato). Substitua a senha (nunca versione a real).
CREATE USER IF NOT EXISTS 'auth_api_migration'@'%' IDENTIFIED BY '<SENHA_AUTH_API_MIGRATION>';
GRANT ALL PRIVILEGES ON `auth_api`.* TO 'auth_api_migration'@'%';
--     SÓ FORA DE PRODUÇÃO enquanto a P-37 está aberta (D-AU50 (2); o ato da janela recusa em produção e não cobra estas linhas lá):
--     O que o ATO DA CREDENCIAL lê no central (D-AU50 (2): a única conta da auth-api que alcança `tb_user.password`), por coluna — a lista
--     sai de `src/migration/credentials.ts` (CREDENTIAL_ACT_READS, CHILD_COLUMNS), cerca `src/__tests__/central-grant-fence.test.ts`. As
--     leituras travam (`FOR UPDATE`, `LOCK IN SHARE MODE`); o `npm run test:grants` as roda com `LIMIT 0` numa transação desfeita.
GRANT SELECT (`id`, `password`, `password_set_at`, `password_author_role`, `deleted`) ON `setes_central`.`tb_user` TO 'auth_api_migration'@'%';
GRANT SELECT (`tb_entity_id`, `tb_mailing_id`, `tb_mailing_group_id`, `deleted`) ON `setes_central`.`tb_entity_has_mailing` TO 'auth_api_migration'@'%';
GRANT SELECT (`id`, `email`, `deleted`) ON `setes_central`.`tb_mailing` TO 'auth_api_migration'@'%';
GRANT SELECT (`tb_user_id`, `seq`, `code_hmac`, `failed_attempts`, `used_at`, `created_at`, `updated_at`, `deleted`)
   ON `setes_central`.`tb_user_password_reset` TO 'auth_api_migration'@'%';
GRANT SELECT (`tb_user_id`, `seq`, `kind`, `created_at`, `updated_at`, `deleted`)
   ON `setes_central`.`tb_user_password_reset_notice` TO 'auth_api_migration'@'%';
GRANT SELECT (`tb_user_id`, `seq`, `created_at`, `updated_at`, `deleted`) ON `setes_central`.`tb_user_login_failure` TO 'auth_api_migration'@'%';
GRANT SELECT (`tb_user_id`, `seq`, `created_at`, `updated_at`, `deleted`) ON `setes_central`.`tb_user_login_block_notice` TO 'auth_api_migration'@'%';
--     SÓ FORA DE PRODUÇÃO (molde D-AU14 §2): controle total nas cópias da suíte (as migrations e o ato rodam nelas).
GRANT ALL PRIVILEGES ON `auth\_api\_adv%`.* TO 'auth_api_migration'@'%';

-- 2. SÓ FORA DE PRODUÇÃO (D-AU14, Valdo 2026-11-15: "Não, só fora"): controle total nas CÓPIAS DESCARTÁVEIS da suíte (`auth_api_adv*`,
--    validador `^auth_api_adv[a-z0-9_]*$` em src/db/config.ts), e só nelas — molde D-F53 da nfse-api. O '\_' casa o '_' literal.
--    Em PRODUÇÃO esta linha NÃO é aplicada: sem ela, um serviço que subisse lá sem NODE_ENV=production e com AUTH_DB_NAME de cópia
--    não conseguiria criar um banco vazio e falharia ALTO no boot, em vez de subir calado num banco descartável (achado C do guardião).
--    Diverge de propósito do molde D-F53 ("inócua em produção").
GRANT ALL PRIVILEGES ON `auth\_api\_adv%`.* TO 'auth_api'@'%';

-- 2b. auth-api:AUTH.E2.P3 — o LOGIN lê o banco central e escreve só o ACEITE do convite (D-UC12/D-UC19). Por TABELA e COLUNA, a lista sai de
--     `src/login/central-readiness.ts` (CENTRAL_READS/CENTRAL_WRITES) — cerca `src/__tests__/central-grant-fence.test.ts`: coluna lida pelo
--     código ⊂ esta lista, e NUNCA `tb_user.password`, `activation_key`, `password_set_at` nem as filhas antigas da senha (D-AU14: a senha antiga
--     não é lida nem escrita pela auth-api). A `vw_user_link` é SQL SECURITY DEFINER (sql/70): o SELECT na view basta (ela mesma lê o instante
--     da senha em `tb_user` — o serviço não). Sem nenhum curinga `setes\_%`: o usuário auth_api não alcança schema de cliente.
--     EXCEÇÃO à PADROES_BANCO §11.3 (leitura entre serviços só por view): o login lê TABELAS do central (`tb_user`, `tb_entity`,
--     `tb_institution_has_user`) por coluna — o central é o dono do ator e do vínculo até o P4, e a auth-api é a futura dona do vínculo
--     (D-AU4); decidido no parecer do guardião antes da ficha do P3. RISCO ACEITO (gate adversarial do P3): o UPDATE por coluna não
--     restringe LINHA — uma auth-api comprometida reativaria um vínculo desligado. SUPERADO (frente §7.15, ficha do AUTH.E2.P4): a procedure
--     DEFINER do aceite não vem; a escrita do vínculo segue por coluna no central e passa pelo FATO DA JANELA (`withAccessWrite`; o aceite
--     do login lê o fato — D-AU31); o fechamento por linha é dos gatilhos de lista positiva do central (`ops/access-freeze-central.sql`).
GRANT SELECT ON `setes_central`.`vw_user_link` TO 'auth_api'@'%';
-- auth-api:AUTH.E2.P5 (D-AU29, D-AU36): o par que EXISTE, lido pela tela de permissões. O GRANT de objeto exige o objeto: esta linha só
-- aplica DEPOIS da etapa aditiva do aplicador do central (`npx tsx scripts/access-views.ts --stage additive … --vai`) — no dev, junto
-- do passeio da `AUTH.E2.P7.T5`, com o "vai"; na produção, antes do 1º boot (`DEPLOY.E1.P2.T7`).
GRANT SELECT ON `setes_central`.`vw_interface_privilege` TO 'auth_api'@'%';
GRANT SELECT (`id`, `nick_trade`, `name_company`) ON `setes_central`.`tb_entity` TO 'auth_api'@'%';
-- auth-api:AUTH.E2.P4 (mudança 8): a licença resolve o schema do estabelecimento ALVO e lista os estabelecimentos (a porta delegada)
GRANT SELECT (`id`, `schema_name`, `active`, `deleted`) ON `setes_central`.`tb_institution` TO 'auth_api'@'%';
GRANT SELECT (`id`, `active`, `deleted`, `created_at`) ON `setes_central`.`tb_user` TO 'auth_api'@'%';
-- auth-api:AUTH.E2.P4 (mudança 9): a auth-api é a dona do VÍNCULO e do CONVITE (D-AU4) — INSERT e UPDATE por coluna, nunca DELETE
GRANT SELECT (`tb_institution_id`, `tb_user_id`, `kind`, `active`, `deleted`, `invited_at`, `accepted_at`, `invite_withdrawn_at`),
      INSERT (`tb_institution_id`, `tb_user_id`, `kind`, `active`, `created_at`, `updated_at`, `deleted`, `tb_user_inviter_id`, `invited_at`,
              `accepted_at`),
      UPDATE (`kind`, `active`, `deleted`, `tb_user_inviter_id`, `invited_at`, `accepted_at`, `invite_withdrawn_at`, `updated_at`)
   ON `setes_central`.`tb_institution_has_user` TO 'auth_api'@'%';
-- D-AU33 (mudança 9): SÓ a amarra do ator virgem do `admitUser` lê a cadeia de cadastro — o e-mail do grupo LOGIN do ator
GRANT SELECT (`tb_entity_id`, `tb_mailing_id`, `tb_mailing_group_id`, `deleted`) ON `setes_central`.`tb_entity_has_mailing` TO 'auth_api'@'%';
GRANT SELECT (`id`, `email`, `deleted`) ON `setes_central`.`tb_mailing` TO 'auth_api'@'%';
-- 2c. auth-api:AUTH.E2.P4 — o REGISTRO (privilégios, interfaces e os pares) e as leituras do catálogo (o motor de campos, a `page_size` da
--     lista e a zona do estabelecimento). Por TABELA e COLUNA, com INSERT e UPDATE separados — a lista sai de `src/login/central-readiness.ts`
--     (CENTRAL_READS/CENTRAL_WRITES), cerca `src/__tests__/central-grant-fence.test.ts`. Nunca DELETE (soft delete); o setes-api PERDE a
--     escrita destas tabelas na janela (gatilhos de lista positiva — `ops/access-freeze-central.sql`).
-- auth-api:AUTH.E4.P1 (PM-33): `vendor_only` (a marca "tela só da Setes", NOT NULL sem DEFAULT) nasce pelo script central 89 do
-- setes-api:MENU.E3.P6 — o GRANT de coluna exige a coluna: esta linha só aplica DEPOIS do 89 (no dev, na janela, com o "vai").
GRANT SELECT (`id`, `group_default`, `i18n_key`, `description`, `kind`, `vendor_only`, `position`, `deleted`),
      INSERT (`id`, `group_default`, `i18n_key`, `description`, `kind`, `vendor_only`, `position`, `created_at`, `updated_at`),
      UPDATE (`group_default`, `i18n_key`, `description`, `kind`, `vendor_only`, `position`, `deleted`, `updated_at`)
   ON `setes_central`.`tb_interface` TO 'auth_api'@'%';
GRANT SELECT (`id`, `description`, `deleted`),
      INSERT (`id`, `description`, `created_at`, `updated_at`),
      UPDATE (`description`, `deleted`, `updated_at`)
   ON `setes_central`.`tb_privilege` TO 'auth_api'@'%';
GRANT SELECT (`tb_interface_id`, `tb_privilege_id`, `active`, `deleted`),
      INSERT (`tb_interface_id`, `tb_privilege_id`, `active`, `created_at`, `updated_at`, `deleted`),
      UPDATE (`active`, `deleted`, `updated_at`)
   ON `setes_central`.`tb_interface_has_privilege` TO 'auth_api'@'%';
GRANT SELECT (`tb_interface_id`, `field_name`, `table_name`, `kind`, `required`, `deleted`)
   ON `setes_central`.`tb_interface_has_field` TO 'auth_api'@'%';
GRANT SELECT (`tb_interface_id`, `name`, `description`, `kind`, `options`, `default_content`, `scope`, `deleted`)
   ON `setes_central`.`tb_interface_has_config` TO 'auth_api'@'%';

-- 2d. auth-api:AUTH.E2.P4 (D-AU26) — os schemas de CLIENTE: a conta de serviço só LÊ e CHAMA as procedures (`ops/tenant-writers.sql`,
--     instaladas no banco da casa por `scripts/tenant-writers.ts`; o EXECUTE é o da §1); quem escreve
--     é a CONTA-DONA, DEFINER das procedures. O curinga `setes\_%` também casaria `setes_central` — cada conta que o recebe tem a LINHA DE
--     SOMBRA (molde `nfse-api/ops/grants.sql` §1a): o motor usa a linha de banco mais específica, e a do `setes_central` fica só com
--     `SHOW VIEW` (garante a linha com SELECT + SHOW VIEW → tira o SELECT; vazia, o motor a apagaria e o curinga voltaria a valer). Sem
--     ela o curinga leria `setes_central.tb_user.password`. Os GRANT por coluna do central (§2b, §2c) seguem valendo (são de tabela).
-- (a) a conta de serviço: SELECT nos clientes, nada mais.
GRANT SELECT ON `setes\_%`.* TO 'auth_api'@'%';
GRANT SELECT, SHOW VIEW ON `setes_central`.* TO 'auth_api'@'%';
REVOKE SELECT ON `setes_central`.* FROM 'auth_api'@'%';
-- (b) a CONTA-DONA: bloqueada (ACCOUNT LOCK) e sem senha utilizável — não entra no banco; só empresta o DEFINER às procedures. O GRANT de
--     banco alcança TODAS as tabelas do cliente: quem restringe às duas (`tb_institution_has_interface`, `tb_user_has_privilege`) é o texto
--     das procedures (cerca `src/__tests__/tenant-writers.test.ts`). Nenhum DELETE. O hash é 40 dígitos hexadecimais SORTEADOS (gerados
--     direto, não vêm de senha nenhuma — nenhuma senha os produz conhecidamente): o MariaDB recusa hash fora da forma (1372, "should be a
--     41-digit hexadecimal number" — gate socrático 2026-12-13), então o `*THISISNOTAVALID…` do MySQL não serve aqui. No MySQL 8 a mesma
--     linha é `IDENTIFIED WITH mysql_native_password AS '<o mesmo hash>' ACCOUNT LOCK`.
CREATE USER IF NOT EXISTS 'auth_api_tenant_writer'@'localhost'
  IDENTIFIED BY PASSWORD '*F696832C8113164C2395A8C5120B12CE6E290B43' ACCOUNT LOCK;
ALTER USER 'auth_api_tenant_writer'@'localhost' ACCOUNT LOCK;
GRANT SELECT, INSERT, UPDATE ON `setes\_%`.* TO 'auth_api_tenant_writer'@'localhost';
GRANT SELECT, SHOW VIEW ON `setes_central`.* TO 'auth_api_tenant_writer'@'localhost';
REVOKE SELECT ON `setes_central`.* FROM 'auth_api_tenant_writer'@'localhost';
-- (c) SÓ FORA DE PRODUÇÃO (molde D-AU14 §2): a conta-dona nas cópias da suíte (a prova do DEFINER bloqueado em descartável), a conta de
--     TESTE do sync, `auth_api_adv_sync`@'%', só nas cópias (o ramo `kind='SYNC'` dos gatilhos do central — `grants.live.test.ts`), e a
--     conta de TESTE sem DDL, `auth_api_adv_exec`@'%' (AUTH.E2.P7.T7, D-AU50 (4)): só DML nas cópias — a prova de que a conta do serviço
--     grava e é recusada em CREATE, DROP, TRUNCATE e TRIGGER (`service-account.live.test.ts`). Substitua as senhas (nunca versione as
--     reais; a suíte as lê de AUTH_LIVE_SYNC_PASSWORD e AUTH_LIVE_EXEC_PASSWORD). Em PRODUÇÃO estas linhas NÃO são aplicadas.
GRANT SELECT, INSERT, UPDATE, EXECUTE ON `auth\_api\_adv%`.* TO 'auth_api_tenant_writer'@'localhost';
CREATE USER IF NOT EXISTS 'auth_api_adv_sync'@'%' IDENTIFIED BY '<senha-de-teste-do-sync>';
GRANT SELECT, INSERT, UPDATE ON `auth\_api\_adv%`.* TO 'auth_api_adv_sync'@'%';
CREATE USER IF NOT EXISTS 'auth_api_adv_exec'@'%' IDENTIFIED BY '<senha-de-teste-sem-ddl>';
GRANT SELECT, INSERT, UPDATE, DELETE ON `auth\_api\_adv%`.* TO 'auth_api_adv_exec'@'%';
-- (d) NA JANELA (não neste script: o ATO DA JANELA as aplica, `scripts/window-act.ts` (b), e as confere por SHOW GRANTS contra as
--     constantes de `src/ops/window-act.ts` — o mesmo texto destas linhas, cerca `src/__tests__/window-act.test.ts`; aplicadas antes, a
--     conta-dona ganharia o banco da casa antes da janela): a conta-dona lê o fato e
--     EXECUTA o validador — as quatro procedures fazem `CALL sp_atw_assert` por dentro, e numa rotina `SQL SECURITY DEFINER` esse CALL é
--     conferido contra o DEFINER (o EXECUTE automático vai para quem CRIA a rotina, não para o DEFINER — gates de 2026-12-13):
--       GRANT SELECT ON `auth_api`.`tb_access_write_cutover` TO 'auth_api_tenant_writer'@'localhost';
--       GRANT EXECUTE ON `auth_api`.* TO 'auth_api_tenant_writer'@'localhost';
--     e as procedures são instaladas no `auth_api` com `--definer auth_api_tenant_writer@localhost` (o (c) do ato).

-- 2e. NA JANELA (auth-api:AUTH.E2.P7.T10; D-AU52) — a DONA das views do central (`vw_interface_catalog`, `vw_user_link`,
--     `vw_interface_privilege`, etapa `window` de `scripts/access-views.ts`): bloqueada como a conta-dona (§2d (b): hash de 40 dígitos
--     SORTEADOS, ACCOUNT LOCK), com SELECT por COLUNA só no que o texto das views LÊ (`src/access-views/text.ts`; em `tb_user` só `id`,
--     `active` e `deleted` — nunca a senha antiga), a `vw_interface_catalog` inteira (a view do par a lê) e o instante da senha da
--     credencial. Não neste script: o ATO DA JANELA a cria e a confere (`scripts/window-act.ts` (b) e (f)); as linhas são o texto das
--     constantes de `src/ops/window-act.ts` (cerca `src/__tests__/window-act.test.ts`, que também confere a lista contra o texto das views):
--       CREATE USER IF NOT EXISTS 'auth_api_view_definer'@'localhost' IDENTIFIED BY PASSWORD '*02C703487416C28619DAF3A3093C0CE6044C15EC' ACCOUNT LOCK;
--       ALTER USER 'auth_api_view_definer'@'localhost' ACCOUNT LOCK;
--       GRANT SELECT (`id`, `i18n_key`, `deleted`) ON `setes_central`.`tb_interface` TO 'auth_api_view_definer'@'localhost';
--       GRANT SELECT (`tb_user_id`, `tb_institution_id`, `kind`, `active`, `deleted`) ON `setes_central`.`tb_institution_has_user` TO 'auth_api_view_definer'@'localhost';
--       GRANT SELECT (`id`, `active`, `deleted`) ON `setes_central`.`tb_user` TO 'auth_api_view_definer'@'localhost';
--       GRANT SELECT (`id`, `schema_name`, `active`, `deleted`) ON `setes_central`.`tb_institution` TO 'auth_api_view_definer'@'localhost';
--       GRANT SELECT (`id`, `description`, `deleted`) ON `setes_central`.`tb_privilege` TO 'auth_api_view_definer'@'localhost';
--       GRANT SELECT (`tb_interface_id`, `tb_privilege_id`, `active`, `deleted`) ON `setes_central`.`tb_interface_has_privilege` TO 'auth_api_view_definer'@'localhost';
--       GRANT SELECT (`tb_interface_id`, `deleted`) ON `setes_central`.`tb_interface_has_config` TO 'auth_api_view_definer'@'localhost';
--       GRANT SELECT (`tb_interface_id`, `deleted`) ON `setes_central`.`tb_interface_has_field` TO 'auth_api_view_definer'@'localhost';
--       GRANT SELECT ON `setes_central`.`vw_interface_catalog` TO 'auth_api_view_definer'@'localhost';
--       GRANT SELECT (`tb_user_id`, `password_set_at`, `deleted`) ON `auth_api`.`tb_user_credential` TO 'auth_api_view_definer'@'localhost';

-- 3. Conferência (suíte `npm run test:grants`, src/__tests__/grants.live.test.ts), pela conexão do 'auth_api':
--    - `SELECT password FROM setes_central.tb_user LIMIT 1`      → ER_TABLEACCESS_DENIED_ERROR (ou ER_DBACCESS_DENIED_ERROR)
--    - `CREATE DATABASE setes_conferencia_auth`                  → ER_DBACCESS_DENIED_ERROR
--    - `CREATE DATABASE fiscal_api_conferencia_auth`             → ER_DBACCESS_DENIED_ERROR
--    - `CREATE DATABASE auth_api_adv_conferencia` + `DROP …`     → passam no dev; em PRODUÇÃO → ER_DBACCESS_DENIED_ERROR (D-AU14)
--    - `SHOW GRANTS FOR CURRENT_USER()`                           → no dev as linhas 1, 2, as da §2b/§2c e as 3 da §2d (a); em produção sem a 2 (mais o USAGE)
--      Em duas fases (AUTH.E2.P7.T7): com o fato da janela NULL no `auth_api`, a linha 1 ainda é o ALL de antes; gravado, é a da §1.
--    - pela conta de MIGRAÇÃO (§1b): as leituras do ato no central, com `LIMIT 0` e as mesmas travas, numa transação desfeita.
--
-- Ordem na implantação: este script ANTES do 1º boot da auth-api.

-- 4. SÓ NO DEV (conhecimento negativo D-F53 §5 da nfse-api, trazido pelo parecer do guardião de 2026-11-15): as conexões LOCAIS
--    autenticam pelo host mais específico ('auth_api'@'localhost', '127.0.0.1', '::1'), que NÃO herda o GRANT do '@%' — e um usuário
--    anônimo ''@'localhost' sombreia o '@%'. Antes de conferir no dev: `SELECT user, host FROM mysql.user WHERE user IN ('auth_api', '')`
--    (e, para as contas do AUTH.E2.P7.T7, `… IN ('auth_api_migration', 'auth_api_adv_exec', '')`);
--    se houver linha local, ela recebe as MESMAS linhas 1 e 2 (com a mesma senha) e as da §2b, §2c e §2d (a) — o curinga sempre com a
--    linha de sombra. NUNCA em produção: lá o usuário só existe no '@%'
--    (GRANT a usuário inexistente criaria um usuário sem senha no MariaDB).
--    Na JANELA (AUTH.E2.P7.T10), o ato recusa na (a) qualquer linha local, anônima ou a mais das contas dele (`scripts/window-act.ts`,
--    gate A10): antes da B5, a linha local espelhada sai (DROP USER dela, com o "vai").
