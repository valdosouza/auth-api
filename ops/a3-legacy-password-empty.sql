-- auth-api:AUTH.E3.P1.T3 (a A3, D-AU13; PM-29): ESVAZIA a cópia antiga da senha em `setes_central.tb_user` — `password`,
-- `activation_key`, `password_set_at` e `password_author_role` vão para NULL num UPDATE só, que satisfaz o
-- `ck_user_password_author_has_password` (o papel cai junto com a senha). Nenhuma linha nem coluna apagada; nenhuma DDL nem GRANT.
-- Ficha: projetos/auth-api/SUBJECT/AUTH/ficha-auth-e3-p1-copia-antiga-da-senha.md (Vault), §5 e §6 mudanças 2 e 3.
-- Guardas, por linha, no próprio WHERE:
--   - só roda com o fato da janela gravado (`auth_api.tb_access_write_cutover.cutover_at`);
--   - só pega a linha com pelo menos uma das quatro colunas (o ROW_COUNT() é o mesmo no mysql.exe e no mysql2, que liga FOUND_ROWS);
--   - só esvazia a linha cuja senha é NULL ou cuja credencial existe em `auth_api.tb_user_credential`. A linha com senha e sem
--     credencial fica intacta e aparece em `senha_sem_credencial` no "depois".
-- `updated_at` não muda (não tem ON UPDATE no DDL; suposição A-5 da ficha).
-- Só com o "vai" literal do Valdo (governanca/dados/marcos.md, D1). Rodar:
--   mysql.exe -h 127.0.0.1 -P 3306 -u <conta> -p --default-character-set=utf8mb4 -e "source <caminho>/ops/a3-legacy-password-empty.sql"
-- Saída, em ordem: as contagens de antes, o ROW_COUNT() do UPDATE, as contagens de depois.
-- contagem-inicio
SELECT
  COUNT(*) AS total,
  COALESCE(SUM(u.password IS NOT NULL OR u.activation_key IS NOT NULL OR u.password_set_at IS NOT NULL OR u.password_author_role IS NOT NULL), 0) AS com_alguma_coluna,
  COALESCE(SUM(u.password IS NOT NULL), 0) AS com_password,
  COALESCE(SUM(u.activation_key IS NOT NULL), 0) AS com_activation_key,
  COALESCE(SUM(u.password_set_at IS NOT NULL), 0) AS com_password_set_at,
  COALESCE(SUM(u.password_author_role IS NOT NULL), 0) AS com_password_author_role,
  COALESCE(SUM(u.password IS NOT NULL AND NOT EXISTS (SELECT 1 FROM auth_api.tb_user_credential c WHERE c.tb_user_id = u.id)), 0) AS senha_sem_credencial,
  (SELECT w.cutover_at FROM auth_api.tb_access_write_cutover w WHERE w.id = 1) AS cutover_at
FROM setes_central.tb_user u;
-- contagem-fim
START TRANSACTION;
UPDATE setes_central.tb_user u
SET u.password = NULL, u.activation_key = NULL, u.password_set_at = NULL, u.password_author_role = NULL
WHERE EXISTS (SELECT 1 FROM auth_api.tb_access_write_cutover w WHERE w.id = 1 AND w.cutover_at IS NOT NULL)
  AND (u.password IS NOT NULL OR u.activation_key IS NOT NULL OR u.password_set_at IS NOT NULL OR u.password_author_role IS NOT NULL)
  AND (u.password IS NULL OR EXISTS (SELECT 1 FROM auth_api.tb_user_credential c WHERE c.tb_user_id = u.id));
SELECT ROW_COUNT() AS linhas_esvaziadas;
-- contagem-inicio
SELECT
  COUNT(*) AS total,
  COALESCE(SUM(u.password IS NOT NULL OR u.activation_key IS NOT NULL OR u.password_set_at IS NOT NULL OR u.password_author_role IS NOT NULL), 0) AS com_alguma_coluna,
  COALESCE(SUM(u.password IS NOT NULL), 0) AS com_password,
  COALESCE(SUM(u.activation_key IS NOT NULL), 0) AS com_activation_key,
  COALESCE(SUM(u.password_set_at IS NOT NULL), 0) AS com_password_set_at,
  COALESCE(SUM(u.password_author_role IS NOT NULL), 0) AS com_password_author_role,
  COALESCE(SUM(u.password IS NOT NULL AND NOT EXISTS (SELECT 1 FROM auth_api.tb_user_credential c WHERE c.tb_user_id = u.id)), 0) AS senha_sem_credencial,
  (SELECT w.cutover_at FROM auth_api.tb_access_write_cutover w WHERE w.id = 1) AS cutover_at
FROM setes_central.tb_user u;
-- contagem-fim
COMMIT;
