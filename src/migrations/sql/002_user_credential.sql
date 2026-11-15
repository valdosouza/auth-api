-- auth-api · 002 · a CREDENCIAL e as filhas no banco `auth_api` (auth-api:AUTH.E2.P2; D-AU4, D-AU5, D-AU11, D-AU15)
--
-- O conceito (parecer do guardião, 2026-11-15): a credencial é o segredo pelo qual um ATOR (`setes_central.tb_user`) prova quem é. Nasce
-- do fato "senha definida" (cadastro, convite, troca, script do Super). Uma linha existe se, e só se, a senha existe: "sem credencial" =
-- AUSÊNCIA de linha (a A-PV23 acaba). 1:1 com o usuário por `tb_user_id`, SEM FK para outro banco (PADROES_BANCO §11.1).
--
-- Origem do dado (o ato `scripts/migrate-credentials.ts`, só na janela da A2 — AUTH.E2.P7): `tb_user.password` / `password_set_at` /
-- `password_author_role` e o e-mail de LOGIN da cadeia de cadastro (grupo 2). Hash, e-mail e `seq` das filhas são copiados BYTE A BYTE:
-- o HMAC do código de troca aberto assina user:seq:hash:e-mail:código (sql/67 do setes-api).
--
-- D-AU15 (Valdo, 2026-11-15): conta EXCLUÍDA com senha também vira credencial, com deleted='S'; o e-mail de login é ÚNICO só entre
-- credenciais VIVAS (coluna gerada — o MariaDB 10.4 não tem índice parcial).
-- D-AU11: o hash vem no formato em que está — scrypt da casa ou MD5 legado (32 hex), que o login regrava em scrypt.

CREATE TABLE IF NOT EXISTS `tb_user_credential` (
  `tb_user_id`           int(11)      NOT NULL COMMENT 'O ator (tb_user.id do banco central do produto) - 1:1, sem FK entre bancos',
  `login_email`          varchar(100) NOT NULL COMMENT 'E-mail de LOGIN, fato da credencial, imutavel (D-UC1) - mesmo tipo de tb_mailing.email',
  `password_hash`        varchar(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT 'Hash da casa: scrypt$N=..,r=..,p=..$sal$chave ou MD5 legado (32 hex)',
  `password_set_at`      datetime     DEFAULT NULL COMMENT 'Instante UTC em que a senha vigente foi definida (D-EA7); NULL = anterior ao fato',
  `password_author_role` char(1)      DEFAULT NULL COMMENT 'D-UC19: T titular, A administrador, O operador; NULL = desconhecido',
  `created_at`           datetime     NOT NULL COMMENT 'Instante UTC em que a linha nasceu (no ato da migracao = o instante do ato)',
  `updated_at`           datetime     DEFAULT NULL,
  `deleted`              char(1)      NOT NULL DEFAULT 'N' COMMENT 'S = credencial de conta excluida (D-AU15)',
  `login_email_live`     varchar(100) AS (IF(`deleted` = 'N', `login_email`, NULL)) PERSISTENT COMMENT 'Derivada: o e-mail so enquanto viva - chave do UNIQUE entre vivas (D-AU15)',
  PRIMARY KEY (`tb_user_id`),
  UNIQUE KEY `uq_user_credential_login_email_live` (`login_email_live`),
  CONSTRAINT `ck_user_credential_user_id` CHECK (`tb_user_id` > 0),
  -- o `$` do PCRE aceita uma quebra de linha final (gate adversarial do P2): a 2ª condição fecha controle e espaço em qualquer posição
  CONSTRAINT `ck_user_credential_password_hash` CHECK (
    (`password_hash` REGEXP '^scrypt[$]N=[0-9]{1,7},r=[0-9]{1,2},p=[0-9]{1,2}[$][A-Za-z0-9+/]{22}==[$][A-Za-z0-9+/]{43}=$'
     OR `password_hash` REGEXP '^[0-9A-Fa-f]{32}$')
    AND `password_hash` NOT REGEXP '[[:cntrl:][:space:]]'),
  CONSTRAINT `ck_user_credential_author_role` CHECK (`password_author_role` IS NULL OR `password_author_role` COLLATE utf8mb4_bin IN ('T', 'A', 'O')),
  CONSTRAINT `ck_user_credential_author_has_set_at` CHECK (`password_author_role` IS NULL OR `password_set_at` IS NOT NULL),
  CONSTRAINT `ck_user_credential_deleted` CHECK (`deleted` COLLATE utf8mb4_bin IN ('S', 'N')),
  CONSTRAINT `ck_user_credential_login_email` CHECK (CHAR_LENGTH(TRIM(`login_email`)) > 0 AND `login_email` = TRIM(`login_email`)
    AND `login_email` NOT REGEXP '[[:cntrl:]\\p{Cc}\\p{Cf}\\x{00A0}\\x{2028}\\x{2029}]')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='D-AU5: a credencial do ator - uma linha se e so se a senha existe';

-- Gatilhos da credencial (gate adversarial do P2 — a defesa no MOTOR, não na disciplina de cada escritor):
--  * o e-mail de login nunca muda (D-UC1): comparação BINÁRIA (a _ci aceitaria trocar a caixa calada);
--  * CARIMBO: toda escrita que NÃO é o ato da migração grava `updated_at` = agora — é a cerca da re-sincronia (o ato recusa linha do
--    destino com `updated_at`, porque a auth-api já escreveu nela). O carimbo só é dispensado na sessão que liga
--    `@auth_credential_resync = 1` E não é a conta da aplicação (`auth_api`): o ato roda com a conta ADMINISTRATIVA (D-AU14), e o
--    serviço, mesmo ligando a variável por bug, continua carimbado (sonda do boot). Com ela o ato grava a cópia com `updated_at` NULL
--    ("a linha ainda é cópia" — exceção registrada no PADROES_BANCO §3). Limite honesto: a conta `auth_api` tem ALL no banco (cria os
--    gatilhos pelas migrations) — a guarda é contra BUG; contra serviço comprometido é a conta separada de migração (achado do P7);
--  * nada se apaga (§3.1), para NINGUÉM: DELETE — e o REPLACE, que apaga e insere, trocando o e-mail por trás do gatilho de UPDATE — é
--    recusado sempre (o ato nunca apaga).
DROP TRIGGER IF EXISTS `trg_user_credential_login_email_immutable`;
DROP TRIGGER IF EXISTS `trg_user_credential_bi`;
CREATE TRIGGER `trg_user_credential_bi` BEFORE INSERT ON `tb_user_credential` FOR EACH ROW
BEGIN
  IF COALESCE(@auth_credential_resync, 0) <> 1 OR SUBSTRING_INDEX(USER(), '@', 1) = 'auth_api' THEN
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
  IF COALESCE(@auth_credential_resync, 0) <> 1 OR SUBSTRING_INDEX(USER(), '@', 1) = 'auth_api' THEN
    SET NEW.`updated_at` = UTC_TIMESTAMP();
  END IF;
END;

DROP TRIGGER IF EXISTS `trg_user_credential_bd`;
CREATE TRIGGER `trg_user_credential_bd` BEFORE DELETE ON `tb_user_credential` FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'PADROES 3.1: credencial nao se apaga (DELETE/REPLACE recusados)';
END;

-- Filhas: fatos julgados CONTRA a credencial (o código assina o hash; a falha só existe com credencial — A-EA3). Mesmas colunas, CHECKs e
-- PK (tb_user_id, seq) de setes_central (sql/67 e sql/74 do setes-api); a FK passa a ser INTERNA ao auth_api, para a credencial.
-- O `seq` é MAX+1 por usuário sob a trava da LINHA DA CREDENCIAL (PADROES §9 regras 7/12) — os escritores são do P3.
CREATE TABLE IF NOT EXISTS `tb_user_password_reset` (
  `tb_user_id`      int(11)     NOT NULL COMMENT 'Dono da credencial',
  `seq`             int(11)     NOT NULL COMMENT 'N-esimo codigo do usuario: MAX+1 sob FOR UPDATE da credencial; vale so o maior',
  `code_hmac`       char(64)    NOT NULL COMMENT 'HMAC-SHA256 hex de user:seq:hash da senha:e-mail de login:codigo (segredo fora do banco) - nunca o codigo',
  `failed_attempts` smallint(6) NOT NULL DEFAULT 0 COMMENT 'Tentativas erradas enquanto o codigo valia (para no teto)',
  `used_at`         datetime    DEFAULT NULL COMMENT 'Instante UTC do uso - write-once (NULL -> instante)',
  `created_at`      datetime    NOT NULL COMMENT 'Instante UTC da emissao = inicio do prazo',
  `updated_at`      datetime    DEFAULT NULL,
  `deleted`         char(1)     NOT NULL DEFAULT 'N',
  PRIMARY KEY (`tb_user_id`, `seq`),
  CONSTRAINT `fk_user_password_reset_to_credential` FOREIGN KEY (`tb_user_id`) REFERENCES `tb_user_credential` (`tb_user_id`)
    ON DELETE NO ACTION ON UPDATE NO ACTION,
  CONSTRAINT `ck_user_password_reset_seq` CHECK (`seq` > 0),
  CONSTRAINT `ck_user_password_reset_code_hmac` CHECK (`code_hmac` COLLATE utf8mb4_bin REGEXP '^[0-9a-f]{64}$'),
  CONSTRAINT `ck_user_password_reset_failed_attempts` CHECK (`failed_attempts` >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='Q-PV38: autorizacao de uso unico para redefinir a senha';

CREATE TABLE IF NOT EXISTS `tb_user_password_reset_notice` (
  `tb_user_id` int(11)  NOT NULL COMMENT 'Dono da credencial avisado',
  `seq`        int(11)  NOT NULL COMMENT 'N-esimo aviso do usuario: MAX+1 sob FOR UPDATE da credencial',
  `kind`       char(1)  NOT NULL COMMENT 'Causa (forense): E = codigo esgotado por erradas | C = teto de emissoes atingido',
  `created_at` datetime NOT NULL COMMENT 'Instante UTC em que o sistema tomou a vaga da hora (e-mail sai depois do COMMIT)',
  `updated_at` datetime DEFAULT NULL,
  `deleted`    char(1)  NOT NULL DEFAULT 'N',
  PRIMARY KEY (`tb_user_id`, `seq`),
  CONSTRAINT `fk_user_password_reset_notice_to_credential` FOREIGN KEY (`tb_user_id`) REFERENCES `tb_user_credential` (`tb_user_id`)
    ON DELETE NO ACTION ON UPDATE NO ACTION,
  CONSTRAINT `ck_user_password_reset_notice_seq`  CHECK (`seq` > 0),
  CONSTRAINT `ck_user_password_reset_notice_kind` CHECK (`kind` COLLATE utf8mb4_bin IN ('E', 'C'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='D-RS4: aviso ao dono de que alguem forca a recuperacao (1/h por conta)';

CREATE TABLE IF NOT EXISTS `tb_user_login_failure` (
  `tb_user_id` int(11)  NOT NULL COMMENT 'Dono da credencial contra a qual a senha errada foi julgada',
  `seq`        int(11)  NOT NULL COMMENT 'N-esima falha do usuario: MAX+1 sob FOR UPDATE da credencial',
  `created_at` datetime NOT NULL COMMENT 'Instante UTC (NOW do banco) do julgamento - a janela de 15 min da D-EA1 le este relogio',
  `updated_at` datetime DEFAULT NULL COMMENT 'Padrao da casa; fato imutavel - sem escritor depois do INSERT',
  `deleted`    char(1)  NOT NULL DEFAULT 'N' COMMENT 'Padrao da casa; sem escritor - o julgamento conta toda linha',
  PRIMARY KEY (`tb_user_id`, `seq`),
  KEY `idx_user_login_failure_window` (`tb_user_id`, `created_at`),
  CONSTRAINT `fk_user_login_failure_to_credential` FOREIGN KEY (`tb_user_id`) REFERENCES `tb_user_credential` (`tb_user_id`)
    ON DELETE NO ACTION ON UPDATE NO ACTION,
  CONSTRAINT `ck_user_login_failure_seq` CHECK (`seq` > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='D-EA2: senha errada julgada contra a credencial; bloqueio = 10+ em 15 min (derivado)';

CREATE TABLE IF NOT EXISTS `tb_user_login_block_notice` (
  `tb_user_id` int(11)  NOT NULL COMMENT 'Dono da credencial avisado',
  `seq`        int(11)  NOT NULL COMMENT 'N-esimo aviso do usuario: MAX+1 sob FOR UPDATE da credencial',
  `created_at` datetime NOT NULL COMMENT 'Instante UTC em que o sistema tomou a vaga da hora (e-mail sai depois do COMMIT)',
  `updated_at` datetime DEFAULT NULL COMMENT 'Padrao da casa; sem escritor depois do INSERT',
  `deleted`    char(1)  NOT NULL DEFAULT 'N' COMMENT 'Padrao da casa; sem escritor',
  PRIMARY KEY (`tb_user_id`, `seq`),
  CONSTRAINT `fk_user_login_block_notice_to_credential` FOREIGN KEY (`tb_user_id`) REFERENCES `tb_user_credential` (`tb_user_id`)
    ON DELETE NO ACTION ON UPDATE NO ACTION,
  CONSTRAINT `ck_user_login_block_notice_seq` CHECK (`seq` > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='D-EA3: vaga horaria do aviso ao dono de que o login foi bloqueado (1/h por conta)';

-- Gatilhos das filhas (gate adversarial do P2): o código de troca é a única filha com escritor depois do INSERT (tentativas, uso) — toda
-- escrita fora do ato carimba `updated_at` (a cerca da re-sincronia); nada se apaga em nenhuma delas (§3.1), para ninguém. A filha NOVA
-- escrita pela auth-api não precisa de carimbo: o ato a recusa por não ter par na origem.
-- toda filha escrita fora do ato nasce carimbada (gate adversarial, 3ª rodada — B3)
DROP TRIGGER IF EXISTS `trg_user_password_reset_bi`;
CREATE TRIGGER `trg_user_password_reset_bi` BEFORE INSERT ON `tb_user_password_reset` FOR EACH ROW
BEGIN
  IF COALESCE(@auth_credential_resync, 0) <> 1 OR SUBSTRING_INDEX(USER(), '@', 1) = 'auth_api' THEN
    SET NEW.`updated_at` = UTC_TIMESTAMP();
  END IF;
END;

DROP TRIGGER IF EXISTS `trg_user_password_reset_notice_bi`;
CREATE TRIGGER `trg_user_password_reset_notice_bi` BEFORE INSERT ON `tb_user_password_reset_notice` FOR EACH ROW
BEGIN
  IF COALESCE(@auth_credential_resync, 0) <> 1 OR SUBSTRING_INDEX(USER(), '@', 1) = 'auth_api' THEN
    SET NEW.`updated_at` = UTC_TIMESTAMP();
  END IF;
END;

DROP TRIGGER IF EXISTS `trg_user_login_failure_bi`;
CREATE TRIGGER `trg_user_login_failure_bi` BEFORE INSERT ON `tb_user_login_failure` FOR EACH ROW
BEGIN
  IF COALESCE(@auth_credential_resync, 0) <> 1 OR SUBSTRING_INDEX(USER(), '@', 1) = 'auth_api' THEN
    SET NEW.`updated_at` = UTC_TIMESTAMP();
  END IF;
END;

DROP TRIGGER IF EXISTS `trg_user_login_block_notice_bi`;
CREATE TRIGGER `trg_user_login_block_notice_bi` BEFORE INSERT ON `tb_user_login_block_notice` FOR EACH ROW
BEGIN
  IF COALESCE(@auth_credential_resync, 0) <> 1 OR SUBSTRING_INDEX(USER(), '@', 1) = 'auth_api' THEN
    SET NEW.`updated_at` = UTC_TIMESTAMP();
  END IF;
END;

DROP TRIGGER IF EXISTS `trg_user_password_reset_bu`;
CREATE TRIGGER `trg_user_password_reset_bu` BEFORE UPDATE ON `tb_user_password_reset` FOR EACH ROW
BEGIN
  IF NEW.`tb_user_id` <> OLD.`tb_user_id` OR NEW.`seq` <> OLD.`seq` THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Q-PV38: o codigo de troca nao muda de dono nem de seq';
  END IF;
  IF COALESCE(@auth_credential_resync, 0) <> 1 OR SUBSTRING_INDEX(USER(), '@', 1) = 'auth_api' THEN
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
