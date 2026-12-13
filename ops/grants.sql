-- Permissões MySQL da auth-api (auth-api:AUTH.E2.P1.T2; D-AU4, D-AU7; PADROES_BANCO §11 regra 5) — rodar com um usuário
-- ADMINISTRATIVO na instância única do produto, UMA vez por ambiente. Substitua a senha (nunca versione a real). Idempotente.
--
-- GRANT MÍNIMO deste passo: o usuário `auth_api` manda SÓ no banco dele. Nada em `setes_central`, nos schemas de cliente
-- (`setes_*`), no `fiscal_api` nem em outro banco. O que a A2 precisar a mais entra no passo que precisar, com a sua prova:
--   - AUTH.E2.P2: SELECT nas colunas da credencial em `setes_central.tb_user` (a migração da credencial);
--   - AUTH.E2.P4: escrita no registro e nas concessões (o setes-api perde a dele no mesmo passo).
CREATE USER IF NOT EXISTS 'auth_api'@'%' IDENTIFIED BY '<SENHA_AUTH_API>';

-- 1. Controle total no banco da casa — o executor cria o banco e aplica as migrations no boot.
GRANT ALL PRIVILEGES ON `auth_api`.* TO 'auth_api'@'%';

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
GRANT SELECT (`id`, `group_default`, `i18n_key`, `description`, `kind`, `position`, `deleted`),
      INSERT (`id`, `group_default`, `i18n_key`, `description`, `kind`, `position`, `created_at`, `updated_at`),
      UPDATE (`group_default`, `i18n_key`, `description`, `kind`, `position`, `deleted`, `updated_at`)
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
--     instaladas no banco da casa por `scripts/tenant-writers.ts`; o EXECUTE vem do ALL no `auth_api` até o `AUTH.E2.P7.T7`); quem escreve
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
-- (c) SÓ FORA DE PRODUÇÃO (molde D-AU14 §2): a conta-dona nas cópias da suíte (a prova do DEFINER bloqueado em descartável) e a conta de
--     TESTE do sync, `auth_api_adv_sync`@'%', só nas cópias (o ramo `kind='SYNC'` dos gatilhos do central — `grants.live.test.ts`).
--     Substitua a senha (nunca versione a real; a suíte a lê de AUTH_LIVE_SYNC_PASSWORD). Em PRODUÇÃO estas linhas NÃO são aplicadas.
GRANT SELECT, INSERT, UPDATE, EXECUTE ON `auth\_api\_adv%`.* TO 'auth_api_tenant_writer'@'localhost';
CREATE USER IF NOT EXISTS 'auth_api_adv_sync'@'%' IDENTIFIED BY '<senha-de-teste-do-sync>';
GRANT SELECT, INSERT, UPDATE ON `auth\_api\_adv%`.* TO 'auth_api_adv_sync'@'%';
-- (d) NA JANELA (não neste script: o GRANT de TABELA exige a tabela, e o `auth_api` real não existe no dev — o EXECUTE de banco não
--     exigiria, mas vai junto para a conta-dona não ganhar nada no `auth_api` antes da janela; sem prova automática da forma de produção:
--     item do checklist da janela, conferido com SHOW GRANTS depois de aplicar): a conta-dona lê o fato e
--     EXECUTA o validador — as quatro procedures fazem `CALL sp_atw_assert` por dentro, e numa rotina `SQL SECURITY DEFINER` esse CALL é
--     conferido contra o DEFINER (o EXECUTE automático vai para quem CRIA a rotina, não para o DEFINER — gates de 2026-12-13):
--       GRANT SELECT ON `auth_api`.`tb_access_write_cutover` TO 'auth_api_tenant_writer'@'localhost';
--       GRANT EXECUTE ON `auth_api`.* TO 'auth_api_tenant_writer'@'localhost';
--     e as procedures são instaladas no `auth_api` com `--definer auth_api_tenant_writer@localhost`.

-- 3. Conferência (suíte `npm run test:grants`, src/__tests__/grants.live.test.ts), pela conexão do 'auth_api':
--    - `SELECT password FROM setes_central.tb_user LIMIT 1`      → ER_TABLEACCESS_DENIED_ERROR (ou ER_DBACCESS_DENIED_ERROR)
--    - `CREATE DATABASE setes_conferencia_auth`                  → ER_DBACCESS_DENIED_ERROR
--    - `CREATE DATABASE fiscal_api_conferencia_auth`             → ER_DBACCESS_DENIED_ERROR
--    - `CREATE DATABASE auth_api_adv_conferencia` + `DROP …`     → passam no dev; em PRODUÇÃO → ER_DBACCESS_DENIED_ERROR (D-AU14)
--    - `SHOW GRANTS FOR CURRENT_USER()`                           → no dev as linhas 1, 2, as da §2b/§2c e as 3 da §2d (a); em produção sem a 2 (mais o USAGE)
--
-- Ordem na implantação: este script ANTES do 1º boot da auth-api.

-- 4. SÓ NO DEV (conhecimento negativo D-F53 §5 da nfse-api, trazido pelo parecer do guardião de 2026-11-15): as conexões LOCAIS
--    autenticam pelo host mais específico ('auth_api'@'localhost', '127.0.0.1', '::1'), que NÃO herda o GRANT do '@%' — e um usuário
--    anônimo ''@'localhost' sombreia o '@%'. Antes de conferir no dev: `SELECT user, host FROM mysql.user WHERE user IN ('auth_api', '')`;
--    se houver linha local, ela recebe as MESMAS linhas 1 e 2 (com a mesma senha) e as da §2b, §2c e §2d (a) — o curinga sempre com a
--    linha de sombra. NUNCA em produção: lá o usuário só existe no '@%'
--    (GRANT a usuário inexistente criaria um usuário sem senha no MariaDB).
