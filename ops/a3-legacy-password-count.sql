-- auth-api:AUTH.E3.P1.T3 (a A3, D-AU13; PM-29): a MEDIÇÃO da cópia antiga da senha em `setes_central.tb_user`. Só lê.
-- Ficha: projetos/auth-api/SUBJECT/AUTH/ficha-auth-e3-p1-copia-antiga-da-senha.md (Vault), §5 e §6 mudanças 2 e 3.
-- O bloco de contagem abaixo é o MESMO texto que `a3-legacy-password-empty.sql` roda antes e depois do UPDATE (o teste
-- `src/__tests__/legacy-password-empty.live.test.ts` confere que os dois não divergem).
-- Rodar: mysql.exe -h 127.0.0.1 -P 3306 -u <conta> -p --default-character-set=utf8mb4 -e "source <caminho>/ops/a3-legacy-password-count.sql"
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
