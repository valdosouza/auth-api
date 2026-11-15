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

-- 3. Conferência (suíte `npm run test:grants`, src/__tests__/grants.live.test.ts), pela conexão do 'auth_api':
--    - `SELECT password FROM setes_central.tb_user LIMIT 1`      → ER_TABLEACCESS_DENIED_ERROR (ou ER_DBACCESS_DENIED_ERROR)
--    - `CREATE DATABASE setes_conferencia_auth`                  → ER_DBACCESS_DENIED_ERROR
--    - `CREATE DATABASE fiscal_api_conferencia_auth`             → ER_DBACCESS_DENIED_ERROR
--    - `CREATE DATABASE auth_api_adv_conferencia` + `DROP …`     → passam no dev; em PRODUÇÃO → ER_DBACCESS_DENIED_ERROR (D-AU14)
--    - `SHOW GRANTS FOR CURRENT_USER()`                           → no dev só as linhas 1 e 2; em produção só a linha 1 (mais o USAGE)
--
-- Ordem na implantação: este script ANTES do 1º boot da auth-api.

-- 4. SÓ NO DEV (conhecimento negativo D-F53 §5 da nfse-api, trazido pelo parecer do guardião de 2026-11-15): as conexões LOCAIS
--    autenticam pelo host mais específico ('auth_api'@'localhost', '127.0.0.1', '::1'), que NÃO herda o GRANT do '@%' — e um usuário
--    anônimo ''@'localhost' sombreia o '@%'. Antes de conferir no dev: `SELECT user, host FROM mysql.user WHERE user IN ('auth_api', '')`;
--    se houver linha local, ela recebe as MESMAS linhas 1 e 2 (com a mesma senha). NUNCA em produção: lá o usuário só existe no '@%'
--    (GRANT a usuário inexistente criaria um usuário sem senha no MariaDB).
