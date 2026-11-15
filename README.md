# auth-api

Autoridade de acesso do ERP web (Gestão 2027): credencial, token, vínculo e perfil, registro interface × verbo, concessões e o veredito
(D-AU1). Serviço próprio na porta **3004**, contrato sob **`/v1`**, banco próprio **`auth_api`** na mesma instância MySQL do produto
(D-AU4, D-AU7).

Estado: esqueleto (`auth-api:AUTH.E2.P1`) — o serviço sobe, cria e confere o banco e responde `GET /v1/health`. As peças de acesso
chegam nos passos seguintes da A2.

## Rodar

```bash
cp .env.example .env      # preencha; nunca versione o .env
npm install
npm run dev               # ou: npm run build && npm start
```

Antes do 1º boot num ambiente: `ops/grants.sql` (usuário `auth_api`, GRANT mínimo; a linha das cópias de teste é só fora de produção —
D-AU14).

## Testes

- `npm test` — unitários (sem banco).
- `npm run test:live` — suíte em banco descartável `auth_api_adv_*` (exige `AUTH_LIVE_ADMIN_*` no `.env` do dev).
- `npm run test:grants` — conferência do GRANT com o usuário `auth_api` do dev.

## Banco

- Só `auth_api` (ou cópias `auth_api_adv*` no dev); nunca `setes_*`, sem FK para outro banco (PADROES_BANCO §11.1).
- Migrations em `src/migrations/sql/NNN_nome.sql`, aplicadas no boot (`_migrations (project, version)`, trava nomeada).
- A sessão do banco é estrita (`STRICT_ALL_TABLES`), em UTC e REPEATABLE READ; o servidor com `NO_BACKSLASH_ESCAPES`/`ANSI_QUOTES` não
  sobe. O pool e o executor são cópia gêmea do núcleo `fiscal-api/src/db/` — mudança num muda o outro no mesmo passo.
