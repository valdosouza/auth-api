// A tabela da guarda por roteador do setes-api, lida da MESMA tabela que a guarda dele usa (D-PV14) — auth-api:AUTH.E2.P6 (D-AU38, ficha
// mudança 4); desde o auth-api:AUTH.E2.P11 (D-AU47), SÓ ela. Roda DENTRO do setes-api irmão (cwd = a pasta dele), sem banco e sem gravar
// nada lá:
//
//   Set-Location D:\projetos\setes-api
//   npx tsx --require tsconfig-paths/register D:\projetos\auth-api\scripts\setes-api-declaration.ts --out <arquivo.json>
//
// Monta o gateway do setes-api (é o que registra as guardas por roteador — `listGatedRoutes()`) e grava, em UTF-8 sem BOM, o JSON
// { commit, gatedModules, routes }. O resto do que o setes-api opera (as primitivas de guarda) e as chaves de rota do app são lidos do
// CÓDIGO pela auth-api (`src/test-setup/registry-code.ts`): a lista do setes-api é a própria declaração do pacote desde o 241f8bf de lá, e
// lê-la fazia o gerador ler a si mesmo. Tudo é importado EM EXECUÇÃO a partir do `process.cwd()` (nenhum import estático): o
// `npm run typecheck` da auth-api não compila código do setes-api. O `.env` do setes-api é lido (só leitura) pelo `dotenv` dele, como no
// `scripts/check-privilege-catalog.ts` de lá. Termina com `process.exit` (pool e timers não penduram).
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
  const gatedModules: string[] = gate.listGatedModules()
  if (gatedModules.length === 0) throw new Error('a tabela da guarda por roteador está vazia — o gateway não montou')
  const doc = { commit, gatedModules, routes: gate.listGatedRoutes() }
  fs.writeFileSync(out, JSON.stringify(doc, null, 2) + '\n', 'utf8')
  console.log(`setes-api ${commit.slice(0, 7)}: ${gatedModules.length} módulos guardados, ${doc.routes.length} rotas → ${out}`)
}

try {
  main()
  process.exit(0)
} catch (e) {
  console.error(e instanceof Error ? e.message : e)
  process.exit(1)
}
