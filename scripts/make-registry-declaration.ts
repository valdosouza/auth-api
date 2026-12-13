// Gera o arquivo de contrato da declaração do registro, `contract/registry-declaration.json` (auth-api:AUTH.E2.P6, D-AU38, ficha
// mudança 5): a lista do setes-api (lida pela mesma tabela da guarda dele — a saída de `scripts/setes-api-declaration.ts`) ∪ os pares da
// nfe-api (varredura do código dela, consumidor `nfe`), com o CONFIGURAR da engrenagem do app marcado como derivado (D-AU39). Só LÊ as
// irmãs (D-GP55). Uso:
//
//   npx tsx scripts/make-registry-declaration.ts --setes-api-json <saída do setes-api-declaration.ts> [--check]
//
// `--check` não grava: compara com o arquivo em disco (sem `source` nem `where`) e sai 1 se diferir.
import fs from 'fs'
import path from 'path'
import { execFileSync } from 'child_process'
import { composeDeclaration, comparableDeclaration, SetesApiDeclarationDoc } from '../src/registry/declaration-compare'
import { DECLARATION_FILE, declarationFormProblems } from '../src/registry/declaration'
import { requireSibling, scanNfeApi, installedCoreProblems, NFE_BRANCH_FILE } from '../src/test-setup/registry-fence'

const ROOT = path.join(__dirname, '..')

function arg(name: string): string | null {
  const i = process.argv.indexOf(name)
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : null
}

function main(): number {
  const setesJson = arg('--setes-api-json')
  if (!setesJson) throw new Error('uso: make-registry-declaration.ts --setes-api-json <arquivo> [--check]')
  const setes = JSON.parse(fs.readFileSync(setesJson, 'utf8')) as SetesApiDeclarationDoc
  const nfeDir = requireSibling(ROOT, 'nfe-api', NFE_BRANCH_FILE)
  const core = installedCoreProblems(nfeDir, 'nfe-api')
  const nfe = scanNfeApi(nfeDir)
  if (core.length || nfe.unresolved.length) {
    for (const p of [...core, ...nfe.unresolved]) console.error(`- ${p}`)
    throw new Error('a nfe-api não foi lida por inteiro — a declaração não é gerada')
  }
  const nfeCommit = execFileSync('git', ['-C', nfeDir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  const doc = composeDeclaration(setes, nfe.pairs, { 'setes-api': setes.commit, 'nfe-api': nfeCommit })
  const problems = declarationFormProblems(doc)
  if (problems.length) {
    for (const p of problems) console.error(`- ${p}`)
    throw new Error('a declaração composta tem forma errada')
  }
  const text = JSON.stringify(doc, null, 2) + '\n'
  if (process.argv.includes('--check')) {
    const disk = JSON.parse(fs.readFileSync(DECLARATION_FILE, 'utf8'))
    if (comparableDeclaration(disk) !== comparableDeclaration(doc)) {
      console.error(`${path.relative(ROOT, DECLARATION_FILE)} difere do que o código das irmãs dá — regere sem --check`)
      return 1
    }
    console.log('a declaração em disco confere com o código das irmãs')
    return 0
  }
  fs.writeFileSync(DECLARATION_FILE, text, 'utf8')
  const derived = doc.consumed.filter(c => c.derivedBy).length
  console.log(`declaração gravada: ${doc.consumed.length} pares operados (${derived} derivados), ${doc.reserved.length} reservados, ` +
    `${doc.appRouteKeys.length} chaves de rota — setes-api ${setes.commit.slice(0, 7)}, nfe-api ${nfeCommit.slice(0, 7)}`)
  return 0
}

try {
  process.exit(main())
} catch (e) {
  console.error(e instanceof Error ? e.message : e)
  process.exit(1)
}
