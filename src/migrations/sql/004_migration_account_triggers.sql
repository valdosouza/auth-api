-- auth-api · 004 · os 15 gatilhos da 002 e da 003 refeitos pela CONTA DE MIGRAÇÃO (auth-api:AUTH.E2.P7.T7; D-AU50; escolha 2 da ficha
-- `projetos/auth-api/SUBJECT/AUTH/ficha-auth-e2-p7-gates-passeio-publicacao.md` §3)
--
-- Por que refazer todos: o gatilho roda com o DEFINER, que é quem o criou. A 002 e a 003 rodaram pela conta do serviço (`auth_api`, que tinha
-- ALL); a 004 roda pela `auth_api_migration` (o boot aplica as migrations com ela — `src/db/migration-account.ts`) e passa a ser o DEFINER
-- dos 15. Sem isso, o REVOKE do ALL da `auth_api` na janela (ficha do P7, B5) derrubaria os gatilhos e, com eles, o boot (a sonda da
-- credencial, `src/db/credential-schema.ts`, dispara os gatilhos da 002).
--
-- O que muda no corpo: os que dispensavam ou recusavam PELO NOME da conta do serviço passam à lista POSITIVA (molde
-- `ops/access-freeze-central.sql`): só a `auth_api_migration`, comparada em binário.
--  * o carimbo da credencial e das filhas (7 gatilhos): dispensado só com `@auth_credential_resync = 1` E a conta de migração — a conta
--    administrativa, que antes também passava, agora é carimbada (o ato da credencial roda com a `auth_api_migration`);
--  * o fato da janela (`trg_access_write_cutover_bu`): só a conta de migração o grava.
-- O resto, o mesmo corpo da 002 e da 003. A 002 e a 003 não se editam: o executor guarda só versão e nome. A sonda do fato no boot
-- (`src/access-write/cutover-probe.ts`) tira o corpo esperado da ÚLTIMA migration que cria cada gatilho — esta.
-- Limite que fecha aqui (o da 002 e da 003): a conta do serviço deixa de ter DROP, TRIGGER e o resto da DDL no `auth_api` (B5).

DROP TRIGGER IF EXISTS `trg_user_credential_bi`;
CREATE TRIGGER `trg_user_credential_bi` BEFORE INSERT ON `tb_user_credential` FOR EACH ROW
BEGIN
  IF COALESCE(@auth_credential_resync, 0) <> 1 OR CAST(SUBSTRING_INDEX(USER(), '@', 1) AS BINARY) NOT IN ('auth_api_migration') THEN
    SET NEW.`updated_at` = UTC_TIMESTAMP();
  END IF;
END;

DROP TRIGGER IF EXISTS `trg_user_credential_bu`;
CREATE TRIGGER `trg_user_credential_bu` BEFORE UPDATE ON `tb_user_credential` FOR EACH ROW
BEGIN
  IF NEW.`tb_user_id` <> OLD.`tb_user_id` THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'D-AU5: o dono da credencial (tb_user_id) e imutavel';
  END IF;
  IF CAST(NEW.`login_email` AS BINARY) <> CAST(OLD.`login_email` AS BINARY) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'D-UC1: login_email da credencial e imutavel';
  END IF;
  IF COALESCE(@auth_credential_resync, 0) <> 1 OR CAST(SUBSTRING_INDEX(USER(), '@', 1) AS BINARY) NOT IN ('auth_api_migration') THEN
    SET NEW.`updated_at` = UTC_TIMESTAMP();
  END IF;
END;

DROP TRIGGER IF EXISTS `trg_user_credential_bd`;
CREATE TRIGGER `trg_user_credential_bd` BEFORE DELETE ON `tb_user_credential` FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'PADROES 3.1: credencial nao se apaga (DELETE/REPLACE recusados)';
END;

DROP TRIGGER IF EXISTS `trg_user_password_reset_bi`;
CREATE TRIGGER `trg_user_password_reset_bi` BEFORE INSERT ON `tb_user_password_reset` FOR EACH ROW
BEGIN
  IF COALESCE(@auth_credential_resync, 0) <> 1 OR CAST(SUBSTRING_INDEX(USER(), '@', 1) AS BINARY) NOT IN ('auth_api_migration') THEN
    SET NEW.`updated_at` = UTC_TIMESTAMP();
  END IF;
END;

DROP TRIGGER IF EXISTS `trg_user_password_reset_notice_bi`;
CREATE TRIGGER `trg_user_password_reset_notice_bi` BEFORE INSERT ON `tb_user_password_reset_notice` FOR EACH ROW
BEGIN
  IF COALESCE(@auth_credential_resync, 0) <> 1 OR CAST(SUBSTRING_INDEX(USER(), '@', 1) AS BINARY) NOT IN ('auth_api_migration') THEN
    SET NEW.`updated_at` = UTC_TIMESTAMP();
  END IF;
END;

DROP TRIGGER IF EXISTS `trg_user_login_failure_bi`;
CREATE TRIGGER `trg_user_login_failure_bi` BEFORE INSERT ON `tb_user_login_failure` FOR EACH ROW
BEGIN
  IF COALESCE(@auth_credential_resync, 0) <> 1 OR CAST(SUBSTRING_INDEX(USER(), '@', 1) AS BINARY) NOT IN ('auth_api_migration') THEN
    SET NEW.`updated_at` = UTC_TIMESTAMP();
  END IF;
END;

DROP TRIGGER IF EXISTS `trg_user_login_block_notice_bi`;
CREATE TRIGGER `trg_user_login_block_notice_bi` BEFORE INSERT ON `tb_user_login_block_notice` FOR EACH ROW
BEGIN
  IF COALESCE(@auth_credential_resync, 0) <> 1 OR CAST(SUBSTRING_INDEX(USER(), '@', 1) AS BINARY) NOT IN ('auth_api_migration') THEN
    SET NEW.`updated_at` = UTC_TIMESTAMP();
  END IF;
END;

DROP TRIGGER IF EXISTS `trg_user_password_reset_bu`;
CREATE TRIGGER `trg_user_password_reset_bu` BEFORE UPDATE ON `tb_user_password_reset` FOR EACH ROW
BEGIN
  IF NEW.`tb_user_id` <> OLD.`tb_user_id` OR NEW.`seq` <> OLD.`seq` THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Q-PV38: o codigo de troca nao muda de dono nem de seq';
  END IF;
  IF COALESCE(@auth_credential_resync, 0) <> 1 OR CAST(SUBSTRING_INDEX(USER(), '@', 1) AS BINARY) NOT IN ('auth_api_migration') THEN
    SET NEW.`updated_at` = UTC_TIMESTAMP();
  END IF;
END;

DROP TRIGGER IF EXISTS `trg_user_password_reset_bd`;
CREATE TRIGGER `trg_user_password_reset_bd` BEFORE DELETE ON `tb_user_password_reset` FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'PADROES 3.1: codigo de troca nao se apaga';
END;

DROP TRIGGER IF EXISTS `trg_user_password_reset_notice_bd`;
CREATE TRIGGER `trg_user_password_reset_notice_bd` BEFORE DELETE ON `tb_user_password_reset_notice` FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'PADROES 3.1: aviso de troca nao se apaga';
END;

DROP TRIGGER IF EXISTS `trg_user_login_failure_bd`;
CREATE TRIGGER `trg_user_login_failure_bd` BEFORE DELETE ON `tb_user_login_failure` FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'PADROES 3.1: falha de login nao se apaga';
END;

DROP TRIGGER IF EXISTS `trg_user_login_block_notice_bd`;
CREATE TRIGGER `trg_user_login_block_notice_bd` BEFORE DELETE ON `tb_user_login_block_notice` FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'PADROES 3.1: aviso de bloqueio nao se apaga';
END;

DROP TRIGGER IF EXISTS `trg_access_write_cutover_bi`;
CREATE TRIGGER `trg_access_write_cutover_bi` BEFORE INSERT ON `tb_access_write_cutover` FOR EACH ROW
BEGIN
  IF NEW.`cutover_at` IS NOT NULL THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'PADROES 11.10: o fato da janela nasce NULL; so o ato o grava (UPDATE)';
  END IF;
END;

DROP TRIGGER IF EXISTS `trg_access_write_cutover_bu`;
CREATE TRIGGER `trg_access_write_cutover_bu` BEFORE UPDATE ON `tb_access_write_cutover` FOR EACH ROW
BEGIN
  IF CAST(SUBSTRING_INDEX(USER(), '@', 1) AS BINARY) NOT IN ('auth_api_migration') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'PADROES 11.10: so a conta de migracao grava o fato da janela';
  END IF;
  IF OLD.`cutover_at` IS NOT NULL THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'PADROES 11.10: o fato da janela ja foi gravado e nao muda';
  END IF;
  IF NEW.`cutover_at` IS NOT NULL THEN
    SET NEW.`cutover_at` = UTC_TIMESTAMP();
    SET NEW.`updated_at` = NEW.`cutover_at`;
  END IF;
END;

DROP TRIGGER IF EXISTS `trg_access_write_cutover_bd`;
CREATE TRIGGER `trg_access_write_cutover_bd` BEFORE DELETE ON `tb_access_write_cutover` FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'PADROES 3.1: o fato da janela nao se apaga (DELETE/REPLACE recusados)';
END;
