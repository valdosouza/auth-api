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
--     restringe LINHA — uma auth-api comprometida reativaria um vínculo desligado; o fechamento (procedure DEFINER do aceite com o filtro do
--     pendente, GRANT EXECUTE no lugar do UPDATE) fica para o P4 (escritores do vínculo).
GRANT SELECT ON `setes_central`.`vw_user_link` TO 'auth_api'@'%';
GRANT SELECT (`id`, `nick_trade`) ON `setes_central`.`tb_entity` TO 'auth_api'@'%';
GRANT SELECT (`id`, `active`, `deleted`) ON `setes_central`.`tb_user` TO 'auth_api'@'%';
GRANT SELECT (`tb_institution_id`, `tb_user_id`, `kind`, `active`, `deleted`, `invited_at`, `accepted_at`, `invite_withdrawn_at`),
      UPDATE (`active`, `accepted_at`, `updated_at`)
   ON `setes_central`.`tb_institution_has_user` TO 'auth_api'@'%';

-- 3. Conferência (suíte `npm run test:grants`, src/__tests__/grants.live.test.ts), pela conexão do 'auth_api':
--    - `SELECT password FROM setes_central.tb_user LIMIT 1`      → ER_TABLEACCESS_DENIED_ERROR (ou ER_DBACCESS_DENIED_ERROR)
--    - `CREATE DATABASE setes_conferencia_auth`                  → ER_DBACCESS_DENIED_ERROR
--    - `CREATE DATABASE fiscal_api_conferencia_auth`             → ER_DBACCESS_DENIED_ERROR
--    - `CREATE DATABASE auth_api_adv_conferencia` + `DROP …`     → passam no dev; em PRODUÇÃO → ER_DBACCESS_DENIED_ERROR (D-AU14)
--    - `SHOW GRANTS FOR CURRENT_USER()`                           → no dev as linhas 1, 2 e as 4 da §2b; em produção a 1 e as da §2b (mais o USAGE)
--
-- Ordem na implantação: este script ANTES do 1º boot da auth-api.

-- 4. SÓ NO DEV (conhecimento negativo D-F53 §5 da nfse-api, trazido pelo parecer do guardião de 2026-11-15): as conexões LOCAIS
--    autenticam pelo host mais específico ('auth_api'@'localhost', '127.0.0.1', '::1'), que NÃO herda o GRANT do '@%' — e um usuário
--    anônimo ''@'localhost' sombreia o '@%'. Antes de conferir no dev: `SELECT user, host FROM mysql.user WHERE user IN ('auth_api', '')`;
--    se houver linha local, ela recebe as MESMAS linhas 1 e 2 (com a mesma senha). NUNCA em produção: lá o usuário só existe no '@%'
--    (GRANT a usuário inexistente criaria um usuário sem senha no MariaDB).
