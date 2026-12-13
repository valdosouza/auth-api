-- As procedures dos escritores nos schemas de CLIENTE (auth-api:AUTH.E2.P4, mudança 7; D-AU26). A conta de serviço `auth_api` só LÊ os
-- schemas `setes_*` e CHAMA estas procedures; quem escreve é o DEFINER — a conta-dona `auth_api_tenant_writer`@`localhost` (ACCOUNT LOCK, sem
-- senha utilizável) em produção, a conta administrativa nas cópias da suíte. NÃO rode este arquivo à mão: o instalador
-- `scripts/tenant-writers.ts` troca os marcadores e cria cada procedure com `STRICT_ALL_TABLES` na sessão (fica em ROUTINES.SQL_MODE):
--   __HOUSE__       o banco da casa (onde mora `tb_access_write_cutover`): `auth_api` em produção, a cópia `auth_api_adv*` na suíte;
--   __DEFINER__     a conta DEFINER, já entre crases (`'auth_api_tenant_writer'@'localhost'`);
--   __DISPOSABLE__  vazio, ou — só com `--allow-disposable` (dev e suíte) — a cláusula que abre a cópia `auth_api_adv*`.
--
-- Cada procedure:
--   (1) confere o schema com o MESMO validador do serviço (`src/db/tenant-schema.ts`): 1..64 caracteres, só [a-z0-9_] (pela LISTA de
--       caracteres na colação binária, não por âncora — o `$` do PCRE casa antes de uma quebra de linha final, PADROES §11 regra 16),
--       `setes_` com algo depois e nunca `setes_central`; a cópia só se o instalador a abriu. Recusa: SIGNAL 'TENANT_SCHEMA_REFUSED';
--   (2) lê o FATO DA JANELA por leitura simples (a trava é de quem chama — `withAccessWrite`, LOCK IN SHARE MODE como 1º comando); sem a
--       linha ou com NULL: SIGNAL 'ACCESS_WRITE_CUTOVER_PENDING' (o serviço traduz em 409 pelo nome);
--   (3) recebe as listas como texto de inteiros POSITIVOS separados por vírgula, conferido do mesmo jeito (só [0-9,], forma `n(,n)*`, nenhum
--       número começando por 0 — o `FIND_IN_SET` compara TEXTO: '06' seria concedido pelo CAST e desligado pelo texto; gates 2026-12-13 —,
--       ≤ 2000) e usado
--       por FIND_IN_SET; recusa: SIGNAL 'ID_LIST_REFUSED';
--   (4) escreve SÓ em `tb_institution_has_interface` (a licença) ou `tb_user_has_privilege` (a concessão), qualificadas pelo `PREPARE` com
--       o schema conferido — cerca `src/__tests__/tenant-writers.test.ts`. Nunca DELETE (soft).
-- A escrita entra na transação de quem chama (a procedure não abre nem fecha transação). As mensagens são ASCII ≤ 128.
-- Variáveis de sessão `@atw_*`: o `EXECUTE … USING` do MySQL 8 só aceita variável de usuário; cada procedure as zera no fim.

DROP PROCEDURE IF EXISTS `__HOUSE__`.`sp_atw_assert`
$$
CREATE DEFINER = __DEFINER__ PROCEDURE `__HOUSE__`.`sp_atw_assert`(IN p_schema VARCHAR(255), IN p_list VARCHAR(4000))
  SQL SECURITY DEFINER
  COMMENT 'auth-api:AUTH.E2.P4 - validador do schema, da lista e do fato da janela (D-AU26)'
BEGIN
  DECLARE v_schema VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
  DECLARE v_list VARCHAR(4000) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
  DECLARE v_fact DATETIME DEFAULT NULL;
  SET v_schema = CONVERT(p_schema USING utf8mb4) COLLATE utf8mb4_bin;
  IF v_schema IS NULL OR CHAR_LENGTH(v_schema) < 1 OR CHAR_LENGTH(v_schema) > 64 OR v_schema REGEXP '[^a-z0-9_]'
     OR NOT ((LEFT(v_schema, 6) = 'setes_' AND CHAR_LENGTH(v_schema) > 6 AND v_schema <> 'setes_central') __DISPOSABLE__) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'TENANT_SCHEMA_REFUSED';
  END IF;
  IF p_list IS NOT NULL THEN
    SET v_list = CONVERT(p_list USING utf8mb4) COLLATE utf8mb4_bin;
    IF CHAR_LENGTH(v_list) > 2000 OR v_list REGEXP '[^0-9,]' OR (v_list <> '' AND (LEFT(v_list, 1) = ',' OR RIGHT(v_list, 1) = ','
       OR LOCATE(',,', v_list) > 0 OR LEFT(v_list, 1) = '0' OR LOCATE(',0', v_list) > 0)) THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'ID_LIST_REFUSED';
    END IF;
  END IF;
  SELECT `cutover_at` INTO v_fact FROM `__HOUSE__`.`tb_access_write_cutover` WHERE `id` = 1;
  IF v_fact IS NULL THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'ACCESS_WRITE_CUTOVER_PENDING';
  END IF;
END
$$
DROP PROCEDURE IF EXISTS `__HOUSE__`.`sp_license_lock`
$$
CREATE DEFINER = __DEFINER__ PROCEDURE `__HOUSE__`.`sp_license_lock`(IN p_schema VARCHAR(255), IN p_institution_id INT, IN p_interface_id INT)
  SQL SECURITY DEFINER
  COMMENT 'auth-api:AUTH.E2.P4 - leitura travante da licenca (D-AU26; MySQL 8 pede mais que SELECT para travar)'
BEGIN
  CALL `__HOUSE__`.`sp_atw_assert`(p_schema, NULL);
  SET @atw_inst = p_institution_id, @atw_iface = p_interface_id;
  SET @atw_sql = CONCAT('SELECT `active`, `deleted` FROM `', p_schema, '`.`tb_institution_has_interface`',
    ' WHERE `tb_institution_id` = ? AND `tb_interface_id` = ? FOR UPDATE');
  PREPARE atw_stmt FROM @atw_sql;
  EXECUTE atw_stmt USING @atw_inst, @atw_iface;
  DEALLOCATE PREPARE atw_stmt;
  SET @atw_inst = NULL, @atw_iface = NULL, @atw_sql = NULL;
END
$$
DROP PROCEDURE IF EXISTS `__HOUSE__`.`sp_license_upsert`
$$
CREATE DEFINER = __DEFINER__ PROCEDURE `__HOUSE__`.`sp_license_upsert`(IN p_schema VARCHAR(255), IN p_institution_id INT,
  IN p_interface_id INT, IN p_linked CHAR(1))
  SQL SECURITY DEFINER
  COMMENT 'auth-api:AUTH.E2.P4 - uma marca da licenca: concede (S) ou revoga soft (N) (D-PV34, D-AU26)'
BEGIN
  CALL `__HOUSE__`.`sp_atw_assert`(p_schema, NULL);
  IF p_linked IS NULL OR BINARY p_linked NOT IN ('S', 'N') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'LICENSE_MARK_REFUSED';
  END IF;
  SET @atw_inst = p_institution_id, @atw_iface = p_interface_id;
  IF BINARY p_linked = 'S' THEN
    SET @atw_sql = CONCAT('INSERT INTO `', p_schema, '`.`tb_institution_has_interface`',
      ' (`tb_institution_id`, `tb_interface_id`, `active`, `created_at`, `updated_at`) VALUES (?, ?, ''S'', NOW(), NOW())',
      ' ON DUPLICATE KEY UPDATE `active` = ''S'', `deleted` = ''N'', `updated_at` = NOW()');
  ELSE
    SET @atw_sql = CONCAT('UPDATE `', p_schema, '`.`tb_institution_has_interface` SET `active` = ''N'', `updated_at` = NOW()',
      ' WHERE `tb_institution_id` = ? AND `tb_interface_id` = ?');
  END IF;
  PREPARE atw_stmt FROM @atw_sql;
  EXECUTE atw_stmt USING @atw_inst, @atw_iface;
  DEALLOCATE PREPARE atw_stmt;
  SET @atw_inst = NULL, @atw_iface = NULL, @atw_sql = NULL;
END
$$
DROP PROCEDURE IF EXISTS `__HOUSE__`.`sp_license_insert_missing`
$$
CREATE DEFINER = __DEFINER__ PROCEDURE `__HOUSE__`.`sp_license_insert_missing`(IN p_schema VARCHAR(255), IN p_institution_id INT,
  IN p_interface_ids VARCHAR(4000))
  SQL SECURITY DEFINER
  COMMENT 'auth-api:AUTH.E2.P4 - as estruturais que FALTAM: so cria; linha existente (viva, revogada, apagada) nao muda (D-TM29, A-TM11)'
BEGIN
  DECLARE v_rest VARCHAR(4000) DEFAULT '';
  DECLARE v_id VARCHAR(20);
  DECLARE v_created INT DEFAULT 0;
  CALL `__HOUSE__`.`sp_atw_assert`(p_schema, p_interface_ids);
  SET v_rest = p_interface_ids, @atw_inst = p_institution_id;
  SET @atw_exists = CONCAT('SELECT COUNT(*) INTO @atw_n FROM `', p_schema, '`.`tb_institution_has_interface`',
    ' WHERE `tb_institution_id` = ? AND `tb_interface_id` = ? AND FIND_IN_SET(`tb_interface_id`, ?) > 0');
  SET @atw_sql = CONCAT('INSERT INTO `', p_schema, '`.`tb_institution_has_interface`',
    ' (`tb_institution_id`, `tb_interface_id`, `active`, `created_at`, `updated_at`) VALUES (?, ?, ''S'', NOW(), NOW())',
    ' ON DUPLICATE KEY UPDATE `tb_interface_id` = `tb_interface_id`');
  SET @atw_list = p_interface_ids;
  PREPARE atw_exists FROM @atw_exists;
  PREPARE atw_stmt FROM @atw_sql;
  WHILE v_rest <> '' DO
    SET v_id = SUBSTRING_INDEX(v_rest, ',', 1);
    SET v_rest = IF(LOCATE(',', v_rest) > 0, SUBSTRING(v_rest, LOCATE(',', v_rest) + 1), '');
    SET @atw_iface = CAST(v_id AS UNSIGNED);
    EXECUTE atw_exists USING @atw_inst, @atw_iface, @atw_list;
    IF @atw_n = 0 THEN
      EXECUTE atw_stmt USING @atw_inst, @atw_iface;
      SET v_created = v_created + 1;
    END IF;
  END WHILE;
  DEALLOCATE PREPARE atw_exists;
  DEALLOCATE PREPARE atw_stmt;
  SET @atw_inst = NULL, @atw_iface = NULL, @atw_sql = NULL, @atw_exists = NULL, @atw_list = NULL, @atw_n = NULL;
  SELECT v_created AS `created`;
END
$$
DROP PROCEDURE IF EXISTS `__HOUSE__`.`sp_user_privilege_set`
$$
CREATE DEFINER = __DEFINER__ PROCEDURE `__HOUSE__`.`sp_user_privilege_set`(IN p_schema VARCHAR(255), IN p_institution_id INT,
  IN p_user_id INT, IN p_interface_id INT, IN p_privilege_ids VARCHAR(4000))
  SQL SECURITY DEFINER
  COMMENT 'auth-api:AUTH.E2.P4 - a concessao: a lista INTEIRA e a autoridade (concede a lista, desliga as demais; vazia desliga tudo)'
BEGIN
  DECLARE v_rest VARCHAR(4000) DEFAULT '';
  DECLARE v_id VARCHAR(20);
  CALL `__HOUSE__`.`sp_atw_assert`(p_schema, p_privilege_ids);
  SET v_rest = p_privilege_ids, @atw_user = p_user_id, @atw_inst = p_institution_id, @atw_iface = p_interface_id,
      @atw_list = p_privilege_ids;
  SET @atw_sql = CONCAT('INSERT INTO `', p_schema, '`.`tb_user_has_privilege`',
    ' (`tb_user_id`, `tb_institution_id`, `tb_interface_id`, `tb_privilege_id`, `active`, `created_at`, `updated_at`, `deleted`)',
    ' VALUES (?, ?, ?, ?, ''S'', NOW(), NOW(), ''N'')',
    ' ON DUPLICATE KEY UPDATE `active` = ''S'', `deleted` = ''N'', `updated_at` = NOW()');
  PREPARE atw_stmt FROM @atw_sql;
  WHILE v_rest <> '' DO
    SET v_id = SUBSTRING_INDEX(v_rest, ',', 1);
    SET v_rest = IF(LOCATE(',', v_rest) > 0, SUBSTRING(v_rest, LOCATE(',', v_rest) + 1), '');
    SET @atw_priv = CAST(v_id AS UNSIGNED);
    EXECUTE atw_stmt USING @atw_user, @atw_inst, @atw_iface, @atw_priv;
  END WHILE;
  DEALLOCATE PREPARE atw_stmt;
  SET @atw_sql = CONCAT('UPDATE `', p_schema, '`.`tb_user_has_privilege` SET `active` = ''N'', `updated_at` = NOW()',
    ' WHERE `tb_user_id` = ? AND `tb_institution_id` = ? AND `tb_interface_id` = ? AND FIND_IN_SET(`tb_privilege_id`, ?) = 0');
  PREPARE atw_stmt FROM @atw_sql;
  EXECUTE atw_stmt USING @atw_user, @atw_inst, @atw_iface, @atw_list;
  DEALLOCATE PREPARE atw_stmt;
  SET @atw_user = NULL, @atw_inst = NULL, @atw_iface = NULL, @atw_priv = NULL, @atw_list = NULL, @atw_sql = NULL;
END
