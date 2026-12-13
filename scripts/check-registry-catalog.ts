// Confere o catálogo VIVO do central contra a declaração da auth-api (auth-api:AUTH.E2.P6, D-AU38; D-PV51 — ficha mudança 7). SÓ LEITURA:
// cinco SELECT no central (`readCatalogFacts`), pela conta do serviço do `.env` (`DB_USER` — o GRANT por coluna da `ops/grants.sql` §2c).
//   npx tsx scripts/check-registry-catalog.ts
// Sai 0 quando não há problema FORA da classe à parte "CONFIGURAR guardado só por config/campo" (D-AU29 — derivado pela
// `vw_interface_privilege`; sai do catálogo na `AUTH.E2.P7.T10`), que é listada sem reprovar (nela entram os pares `derivedBy` — D-AU39);
// sai 1 em qualquer outro problema.
import 'dotenv/config'
import mysql from 'mysql2/promise'
import { centralDb } from '../src/db/central'
import { loadRegistryDeclaration } from '../src/registry/declaration'
import { readCatalogFacts, registryCatalogProblems, registryCatalogLines, problemCount } from '../src/registry/registry-catalog'

async function main(): Promise<number> {
  const decl = loadRegistryDeclaration()
  if (!process.env.DB_USER) throw new Error('DB_USER ausente no .env')
  // conexão SEM banco padrão (o SQL cita o central pelo nome validado) e a sessão em SÓ LEITURA
  const conn = await mysql.createConnection({ host: process.env.DB_HOST ?? '127.0.0.1', port: Number(process.env.DB_PORT ?? 3306),
    user: process.env.DB_USER, password: process.env.DB_PASSWORD ?? '', charset: 'utf8mb4' })
  let facts
  try {
    await conn.query('SET SESSION TRANSACTION READ ONLY')
    facts = await readCatalogFacts(conn)
  } finally { await conn.end() }
  const p = registryCatalogProblems(facts, decl.consumed, decl.reserved)
  const derivedGear = new Set(decl.consumed.filter(c => c.derivedBy).map(c => c.interface))
  console.log(`central ${centralDb()}: ${facts.catalog.length} pares vivos, ${facts.privileges.length} privilégios, ${facts.screens.length} telas, ` +
    `${facts.configurable.length} com config/campo; declaração: ${decl.consumed.length} operados, ${decl.reserved.length} reservados`)
  console.log(`classe à parte (D-AU29 — CONFIGURAR guardado só por config/campo, todos com config ou campo vivo): ${p.configureDerived.length}` +
    (p.configureDerived.length ? ` — ${p.configureDerived.map(k => (derivedGear.has(k) ? `${k} (engrenagem, D-AU39)` : k)).join(', ')}` : ''))
  const lines = registryCatalogLines(p)
  for (const l of lines) console.log(`PROBLEMA: ${l}`)
  const n = problemCount(p)
  console.log(n === 0 ? 'OK — nenhum problema fora da classe à parte' : `REPROVA — ${n} problema(s) fora da classe à parte`)
  return n === 0 ? 0 : 1
}

main().then(code => process.exit(code), e => {
  console.error(e instanceof Error ? e.message : e)
  process.exit(1)
})
