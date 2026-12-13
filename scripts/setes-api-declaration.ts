// O que o setes-api OPERA, lido da MESMA tabela que a guarda dele usa (D-PV14) — auth-api:AUTH.E2.P6 (D-AU38, ficha mudança 4).
// Roda DENTRO do setes-api irmão (cwd = a pasta dele), sem banco e sem gravar nada lá:
//
//   Set-Location D:\projetos\setes-api
//   npx tsx --require tsconfig-paths/register D:\projetos\auth-api\scripts\setes-api-declaration.ts --out <arquivo.json>
//
// Monta o gateway do setes-api (é o que registra as guardas por roteador — `listGatedRoutes()`) e grava, em UTF-8 sem BOM, o JSON
// { commit, gatedModules, routes, consumed, reserved, appRouteKeys }. Tudo é importado EM EXECUÇÃO a partir do `process.cwd()` (nenhum
// import estático): o `npm run typecheck` da auth-api não compila código do setes-api. O `.env` do setes-api é lido (só leitura) pelo
// `dotenv` dele, como no `scripts/check-privilege-catalog.ts` de lá. Termina com `process.exit` (pool e timers não penduram).
// O "Sim, codificar" do Valdo (2026-12-13) aprova executar o gateway do setes-api sem banco a cada `npm run test:fence`.
import fs from 'fs'
import path from 'path'
import { execFileSync } from 'child_process'

function argOut(argv: readonly string[]): string {
  const i = argv.indexOf('--out')
  if (i < 0 || !argv[i + 1]) throw new Error('uso: … setes-api-declaration.ts --out <arquivo.json>')
  return path.resolve(argv[i + 1])
}

function main(): void {
  const out = argOut(process.argv.slice(2))
  const root = process.cwd()
  if (!fs.existsSync(path.join(root, 'src', 'gateway', 'router.ts'))) throw new Error(`cwd não é o setes-api: ${root}`)
  const req = (rel: string): any => require(path.join(root, rel))      // eslint-disable-line @typescript-eslint/no-require-imports
  try { require(require.resolve('dotenv', { paths: [root] })).config({ path: path.join(root, '.env') }) } catch { /* sem dotenv/.env */ }
  const commit = execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  req('src/gateway/router')                                             // montar o gateway registra as guardas (D-PV14)
  const gate = req('src/shared/auth/module-privilege-gate')
  const catalog = req('src/shared/auth/privilege-catalog')
  const appRoutes = req('src/shared/auth/app-interface-routes')
  const gatedModules: string[] = gate.listGatedModules()
  if (gatedModules.length === 0) throw new Error('a tabela da guarda por roteador está vazia — o gateway não montou')
  const doc = {
    commit,
    gatedModules,
    routes: gate.listGatedRoutes(),
    consumed: catalog.consumedPrivileges(),
    reserved: catalog.RESERVED_PRIVILEGES,
    appRouteKeys: appRoutes.APP_INTERFACE_ROUTE_KEYS,
  }
  fs.writeFileSync(out, JSON.stringify(doc, null, 2) + '\n', 'utf8')
  console.log(`setes-api ${commit.slice(0, 7)}: ${gatedModules.length} módulos guardados, ${doc.routes.length} rotas, ` +
    `${doc.consumed.length} pares operados, ${doc.reserved.length} reservados, ${doc.appRouteKeys.length} chaves de rota → ${out}`)
}

try {
  main()
  process.exit(0)
} catch (e) {
  console.error(e instanceof Error ? e.message : e)
  process.exit(1)
}
