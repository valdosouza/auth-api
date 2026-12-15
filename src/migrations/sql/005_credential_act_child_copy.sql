-- auth-api · 005 · o REGISTRO do que o ato da credencial copiou (auth-api:AUTH.E2.P7.T8; D-AU24, D-AU58; achado M1 de 2026-11-15 do P2)
--
-- O conceito (parecer do guardião `setes-conceito` de 2026-12-15, ficha `ficha-auth-e2-p7-gates-passeio-publicacao.md` §9, mudança 6):
-- uma linha registra que o ato da credencial (`src/migration/credentials.ts`) trouxe UMA FILHA do central para o `auth_api`, na 1ª cópia.
-- O grão é o do ato: o ato transforma cada filha em cópia uma a uma, e a regra só pergunta "esta filha já foi copiada?" — existência,
-- que nasce uma vez (a re-sincronia que acha a filha igual ou a faz andar não cria linha). A regra que acusa a filha apagada do destino
-- fora do ato lê ESTE registro (não mais o `created_at` da filha contra o da credencial, que deixava passar calada a filha copiada numa
-- re-sincronia posterior e depois apagada); e a pós-condição do ato exige o registro IGUAL ao destino, chave a chave — o TRUNCATE do
-- próprio registro também é acusado. D-AU58: a credencial NÃO entra (o registro é das filhas).
--
-- Gatilhos (moldes 002, 003 e 004; PADROES §11 regra 15): só a sessão do ato grava — a conta de migração (`auth_api_migration`, lista
-- POSITIVA) com `@auth_credential_resync = 1`; o instante é o do MOTOR; nada muda e nada se apaga (DELETE e REPLACE recusados).
-- Limite honesto (o mesmo da 002 e da 003): TRUNCATE não dispara gatilho e exige DROP — depois da janela só a conta de migração e a
-- administrativa o têm. A guarda vale contra bug e contra o TRUNCATE de UMA tabela (a filha ou o registro); não contra quem trunca as
-- quatro filhas e o registro juntos, nem contra DROP TRIGGER. A credencial (D-AU58): o motor recusa o TRUNCATE de `tb_user_credential`
-- enquanto houver filha ou registro apontando para ela pela FK, salvo `foreign_key_checks = 0` deliberado (provado na suíte,
-- `credential.live.test.ts`). Não há carga inicial: a migration não é o ato; cópia anterior a esta migration sem registro é recusada pela
-- pós-condição (o dev não tinha credencial copiada em 2026-12-15).

CREATE TABLE IF NOT EXISTS `tb_credential_act_child_copy` (
  `tb_user_id` int(11)  NOT NULL COMMENT 'Dono da credencial da filha copiada',
  `kind`       char(1)  NOT NULL COMMENT 'Qual filha: C tb_user_password_reset | A tb_user_password_reset_notice | F tb_user_login_failure | B tb_user_login_block_notice',
  `seq`        int(11)  NOT NULL COMMENT 'O seq da filha copiada, igual ao da origem',
  `created_at` datetime NOT NULL COMMENT 'Instante UTC do ato que fez a 1a copia (o gatilho grava o do motor)',
  `updated_at` datetime DEFAULT NULL COMMENT 'Padrao da casa; sem escritor depois do INSERT',
  `deleted`    char(1)  NOT NULL DEFAULT 'N' COMMENT 'Sempre N: o registro nao se apaga',
  PRIMARY KEY (`tb_user_id`, `kind`, `seq`),
  CONSTRAINT `fk_credential_act_child_copy_to_credential` FOREIGN KEY (`tb_user_id`) REFERENCES `tb_user_credential` (`tb_user_id`)
    ON DELETE NO ACTION ON UPDATE NO ACTION,
  CONSTRAINT `ck_credential_act_child_copy_user_id` CHECK (`tb_user_id` > 0),
  CONSTRAINT `ck_credential_act_child_copy_kind` CHECK (`kind` COLLATE utf8mb4_bin IN ('C', 'A', 'F', 'B')),
  CONSTRAINT `ck_credential_act_child_copy_seq` CHECK (`seq` > 0),
  CONSTRAINT `ck_credential_act_child_copy_deleted` CHECK (`deleted` COLLATE utf8mb4_bin = 'N')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='D-AU24: filha que o ato da credencial copiou para o auth_api - uma linha por 1a copia, so o ato grava';

DROP TRIGGER IF EXISTS `trg_credential_act_child_copy_bi`;
CREATE TRIGGER `trg_credential_act_child_copy_bi` BEFORE INSERT ON `tb_credential_act_child_copy` FOR EACH ROW
BEGIN
  IF COALESCE(@auth_credential_resync, 0) <> 1 OR CAST(SUBSTRING_INDEX(USER(), '@', 1) AS BINARY) NOT IN ('auth_api_migration') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'D-AU24: so o ato da credencial (conta de migracao) grava o registro da copia';
  END IF;
  SET NEW.`created_at` = UTC_TIMESTAMP();
END;

DROP TRIGGER IF EXISTS `trg_credential_act_child_copy_bu`;
CREATE TRIGGER `trg_credential_act_child_copy_bu` BEFORE UPDATE ON `tb_credential_act_child_copy` FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'D-AU24: o registro da copia e imutavel';
END;

DROP TRIGGER IF EXISTS `trg_credential_act_child_copy_bd`;
CREATE TRIGGER `trg_credential_act_child_copy_bd` BEFORE DELETE ON `tb_credential_act_child_copy` FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'D-AU24: o registro da copia nao se apaga';
END;
