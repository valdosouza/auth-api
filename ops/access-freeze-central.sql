-- Os GATILHOS DE LISTA POSITIVA do central (auth-api:AUTH.E2.P4, mudança 11; D-AU27, D-AU28; PADROES §11 regra 15, D-AU24). Na janela
-- (`AUTH.E2.P7`), só as contas da lista escrevem no REGISTRO (`tb_privilege`, `tb_interface`, `tb_interface_has_privilege`) e no VÍNCULO
-- (`tb_institution_has_user`) do `setes_central`: a conta de serviço da auth-api e a conta de MIGRAÇÃO; a conta do setes-sync só no vínculo,
-- e só em linha `kind = 'SYNC'` no NEW e no OLD (a troca de `kind` é recusada). Quem não está na lista recebe SIGNAL 45000 (errno 1644)
-- 'AUTH_A2_ACCESS_FROZEN' em INSERT, UPDATE e DELETE (o REPLACE passa pelos dois). O TRUNCATE pula gatilhos e exige DROP — fora do GRANT.
-- A conta é a do CLIENTE (`USER()`, parte antes do `@`, comparada em binário), não a do DEFINER.
-- NÃO rode este arquivo à mão: `scripts/access-freeze.ts` troca os marcadores (ensaio por padrão; `--vai` aplica):
--   __CENTRAL__   o banco central: `setes_central` na janela, o central falso `auth_api_adv*` na suíte;
--   __ALLOWED__   a lista das contas que escrevem, já entre aspas (`'auth_api', 'setes_migration'`);
--   __SYNC__      a conta do sync, entre aspas, ou `''` (nenhuma — nenhum usuário tem nome vazio).
-- Os nomes `tg_auth_a2_<tabela>_bi/bu/bd` e o CORPO são conferidos por `verifyAccessFreeze` (src/ops/access-freeze.ts).

DROP TRIGGER IF EXISTS `__CENTRAL__`.`tg_auth_a2_tb_privilege_bi`
$$
CREATE TRIGGER `__CENTRAL__`.`tg_auth_a2_tb_privilege_bi` BEFORE INSERT ON `__CENTRAL__`.`tb_privilege` FOR EACH ROW
BEGIN
  IF CAST(SUBSTRING_INDEX(USER(), '@', 1) AS BINARY) NOT IN (__ALLOWED__) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'AUTH_A2_ACCESS_FROZEN';
  END IF;
END
$$
DROP TRIGGER IF EXISTS `__CENTRAL__`.`tg_auth_a2_tb_privilege_bu`
$$
CREATE TRIGGER `__CENTRAL__`.`tg_auth_a2_tb_privilege_bu` BEFORE UPDATE ON `__CENTRAL__`.`tb_privilege` FOR EACH ROW
BEGIN
  IF CAST(SUBSTRING_INDEX(USER(), '@', 1) AS BINARY) NOT IN (__ALLOWED__) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'AUTH_A2_ACCESS_FROZEN';
  END IF;
END
$$
DROP TRIGGER IF EXISTS `__CENTRAL__`.`tg_auth_a2_tb_privilege_bd`
$$
CREATE TRIGGER `__CENTRAL__`.`tg_auth_a2_tb_privilege_bd` BEFORE DELETE ON `__CENTRAL__`.`tb_privilege` FOR EACH ROW
BEGIN
  IF CAST(SUBSTRING_INDEX(USER(), '@', 1) AS BINARY) NOT IN (__ALLOWED__) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'AUTH_A2_ACCESS_FROZEN';
  END IF;
END
$$
DROP TRIGGER IF EXISTS `__CENTRAL__`.`tg_auth_a2_tb_interface_bi`
$$
CREATE TRIGGER `__CENTRAL__`.`tg_auth_a2_tb_interface_bi` BEFORE INSERT ON `__CENTRAL__`.`tb_interface` FOR EACH ROW
BEGIN
  IF CAST(SUBSTRING_INDEX(USER(), '@', 1) AS BINARY) NOT IN (__ALLOWED__) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'AUTH_A2_ACCESS_FROZEN';
  END IF;
END
$$
DROP TRIGGER IF EXISTS `__CENTRAL__`.`tg_auth_a2_tb_interface_bu`
$$
CREATE TRIGGER `__CENTRAL__`.`tg_auth_a2_tb_interface_bu` BEFORE UPDATE ON `__CENTRAL__`.`tb_interface` FOR EACH ROW
BEGIN
  IF CAST(SUBSTRING_INDEX(USER(), '@', 1) AS BINARY) NOT IN (__ALLOWED__) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'AUTH_A2_ACCESS_FROZEN';
  END IF;
END
$$
DROP TRIGGER IF EXISTS `__CENTRAL__`.`tg_auth_a2_tb_interface_bd`
$$
CREATE TRIGGER `__CENTRAL__`.`tg_auth_a2_tb_interface_bd` BEFORE DELETE ON `__CENTRAL__`.`tb_interface` FOR EACH ROW
BEGIN
  IF CAST(SUBSTRING_INDEX(USER(), '@', 1) AS BINARY) NOT IN (__ALLOWED__) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'AUTH_A2_ACCESS_FROZEN';
  END IF;
END
$$
DROP TRIGGER IF EXISTS `__CENTRAL__`.`tg_auth_a2_tb_interface_has_privilege_bi`
$$
CREATE TRIGGER `__CENTRAL__`.`tg_auth_a2_tb_interface_has_privilege_bi` BEFORE INSERT ON `__CENTRAL__`.`tb_interface_has_privilege` FOR EACH ROW
BEGIN
  IF CAST(SUBSTRING_INDEX(USER(), '@', 1) AS BINARY) NOT IN (__ALLOWED__) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'AUTH_A2_ACCESS_FROZEN';
  END IF;
END
$$
DROP TRIGGER IF EXISTS `__CENTRAL__`.`tg_auth_a2_tb_interface_has_privilege_bu`
$$
CREATE TRIGGER `__CENTRAL__`.`tg_auth_a2_tb_interface_has_privilege_bu` BEFORE UPDATE ON `__CENTRAL__`.`tb_interface_has_privilege` FOR EACH ROW
BEGIN
  IF CAST(SUBSTRING_INDEX(USER(), '@', 1) AS BINARY) NOT IN (__ALLOWED__) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'AUTH_A2_ACCESS_FROZEN';
  END IF;
END
$$
DROP TRIGGER IF EXISTS `__CENTRAL__`.`tg_auth_a2_tb_interface_has_privilege_bd`
$$
CREATE TRIGGER `__CENTRAL__`.`tg_auth_a2_tb_interface_has_privilege_bd` BEFORE DELETE ON `__CENTRAL__`.`tb_interface_has_privilege` FOR EACH ROW
BEGIN
  IF CAST(SUBSTRING_INDEX(USER(), '@', 1) AS BINARY) NOT IN (__ALLOWED__) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'AUTH_A2_ACCESS_FROZEN';
  END IF;
END
$$
DROP TRIGGER IF EXISTS `__CENTRAL__`.`tg_auth_a2_tb_institution_has_user_bi`
$$
CREATE TRIGGER `__CENTRAL__`.`tg_auth_a2_tb_institution_has_user_bi` BEFORE INSERT ON `__CENTRAL__`.`tb_institution_has_user` FOR EACH ROW
BEGIN
  IF CAST(SUBSTRING_INDEX(USER(), '@', 1) AS BINARY) NOT IN (__ALLOWED__)
     AND NOT (CAST(SUBSTRING_INDEX(USER(), '@', 1) AS BINARY) IN (__SYNC__) AND CAST(NEW.`kind` AS BINARY) = 'SYNC') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'AUTH_A2_ACCESS_FROZEN';
  END IF;
END
$$
DROP TRIGGER IF EXISTS `__CENTRAL__`.`tg_auth_a2_tb_institution_has_user_bu`
$$
CREATE TRIGGER `__CENTRAL__`.`tg_auth_a2_tb_institution_has_user_bu` BEFORE UPDATE ON `__CENTRAL__`.`tb_institution_has_user` FOR EACH ROW
BEGIN
  IF CAST(SUBSTRING_INDEX(USER(), '@', 1) AS BINARY) NOT IN (__ALLOWED__)
     AND NOT (CAST(SUBSTRING_INDEX(USER(), '@', 1) AS BINARY) IN (__SYNC__) AND CAST(NEW.`kind` AS BINARY) = 'SYNC' AND CAST(OLD.`kind` AS BINARY) = 'SYNC') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'AUTH_A2_ACCESS_FROZEN';
  END IF;
END
$$
DROP TRIGGER IF EXISTS `__CENTRAL__`.`tg_auth_a2_tb_institution_has_user_bd`
$$
CREATE TRIGGER `__CENTRAL__`.`tg_auth_a2_tb_institution_has_user_bd` BEFORE DELETE ON `__CENTRAL__`.`tb_institution_has_user` FOR EACH ROW
BEGIN
  IF CAST(SUBSTRING_INDEX(USER(), '@', 1) AS BINARY) NOT IN (__ALLOWED__)
     AND NOT (CAST(SUBSTRING_INDEX(USER(), '@', 1) AS BINARY) IN (__SYNC__) AND CAST(OLD.`kind` AS BINARY) = 'SYNC') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'AUTH_A2_ACCESS_FROZEN';
  END IF;
END
$$
