-- auth-api · 003 · o FATO DA JANELA de escrita do acesso no banco `auth_api` (auth-api:AUTH.E2.P4, mudança 2; PADROES_BANCO §11 regra 10)
--
-- O conceito (parecer do guardião de 2026-12-12, `prompts/prompt_frente_auth_api.md` §7.16): enquanto o setes-api ainda grava o acesso
-- (registro, vínculo, convite, licença, concessão), a auth-api NÃO grava — quem escreve é um FATO MONOTÔNICO no banco, nunca configuração
-- por processo. O grão do fato é o grão do ATO: a janela é um ato global, então o fato é UMA linha (`id = 1`). Nasce NULL por esta
-- migration; só o ato da janela (`AUTH.E2.P7.T10`; na produção `DEPLOY.E1.P2.T7`, D-AU32) a grava, por último, com a conta
-- administrativa. Todo escritor da auth-api a lê TRAVANDO como 1º comando da transação (`src/access-write/with-access-write.ts`); o
-- aceite do convite no login também (D-AU31). Sem a linha ou com NULL: nada se grava (409 `ACCESS_WRITE_CUTOVER_PENDING`).
--
-- Gatilhos (molde 002; PADROES §11 regra 15): o fato só anda uma vez, NULL → instante do MOTOR; nunca volta, nunca muda, nunca some.
-- A conta do serviço (`auth_api`) nunca o grava — vira lista positiva no `AUTH.E2.P7.T7`, quando as contas se separam.
-- Limite honesto (o mesmo da 002): TRUNCATE não dispara gatilho e exige DROP — quem tem ALL no banco (hoje a conta do serviço, que cria os
-- gatilhos pelas migrations) passa por cima; a guarda é contra BUG do código. Fecha no `AUTH.E2.P7.T7` (conta de migração separada).
-- O boot confere a linha `id = 1`, os três gatilhos pelo NOME e pelo CORPO e os dois CHECKs pelo nome (`src/access-write/cutover-probe.ts`).

CREATE TABLE IF NOT EXISTS `tb_access_write_cutover` (
  `id`         int(11)  NOT NULL COMMENT 'Sempre 1: o ato da janela e global (o grao do fato e o grao do ato)',
  `cutover_at` datetime DEFAULT NULL COMMENT 'Instante UTC do ato da janela; NULL = a auth-api ainda nao grava o acesso. Write-once',
  `created_at` datetime NOT NULL COMMENT 'Instante UTC em que a linha nasceu (a migration)',
  `updated_at` datetime DEFAULT NULL,
  `deleted`    char(1)  NOT NULL DEFAULT 'N' COMMENT 'Sempre N: o fato nao se apaga',
  PRIMARY KEY (`id`),
  CONSTRAINT `ck_access_write_cutover_id` CHECK (`id` = 1),
  CONSTRAINT `ck_access_write_cutover_deleted` CHECK (`deleted` COLLATE utf8mb4_bin = 'N')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='PADROES 11.10: fato da janela de escrita do acesso - linha unica, nasce NULL, so o ato grava';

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
  IF SUBSTRING_INDEX(USER(), '@', 1) = 'auth_api' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'PADROES 11.10: a conta do servico nao grava o fato da janela';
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

INSERT INTO `tb_access_write_cutover` (`id`, `cutover_at`, `created_at`, `updated_at`, `deleted`)
SELECT 1, NULL, UTC_TIMESTAMP(), NULL, 'N' FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `tb_access_write_cutover` WHERE `id` = 1);
