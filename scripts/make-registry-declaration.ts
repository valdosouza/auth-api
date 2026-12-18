// Gera o arquivo de contrato da declaração do registro, `contract/registry-declaration.json` (auth-api:AUTH.E2.P6, D-AU38, ficha
// mudança 5), do CÓDIGO das irmãs (auth-api:AUTH.E2.P11, D-AU47): a tabela da guarda por roteador do setes-api (a saída de
// `scripts/setes-api-declaration.ts`), as primitivas de guarda do setes-api, a nfse-api, a nfe-api e o setes-app (botões e chaves de rota),
// pelo leitor `src/test-setup/registry-code.ts`, o mesmo da cerca. Da declaração anterior vêm só os reservados e a marca `absentBy`
// (decisões, D-PV51) e o "onde" do par que segue igual; o CONFIGURAR da engrenagem do app é derivado (D-AU39). Só LÊ as irmãs (D-GP55).
// Uso (cwd = a auth-api):
//
//   npx tsx scripts/make-registry-declaration.ts --setes-api-json <saída do setes-api-declaration.ts> [--check [--declaration <arquivo>]]
//
// `--check` não grava: compara com o arquivo (sem `source` nem `where`) e sai 1 se diferir; `--declaration` troca o arquivo comparado
// (padrão `contract/registry-declaration.json`) e as marcas vêm dele. Recusa gerar (sai 1) se o código não foi lido por inteiro, se a
// composição tem problema (caso misto da engrenagem, marca órfã) ou se o roteador foi lido noutro commit do setes-api que não o varrido.
import fs from 'fs'
import path from 'path'
import { execFileSync } from 'child_process'
import { composeDeclaration, comparableDeclaration, SetesApiDeclarationDoc } from '../src/registry/declaration-compare'
import { DECLARATION_FILE, declarationFormProblems, loadRegistryDeclaration } from '../src/registry/declaration'
import { siblingDirs, readSiblingCode, siblingCodePairs, siblingCodeProblems } from '../src/test-setup/registry-code'

const ROOT = path.join(__dirname, '..')

function arg(name: string): string | null {
  const i = process.argv.indexOf(name)
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : null
}

const headOf = (dir: string): string => execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()

function refuse(problems: readonly string[], why: string): never {
  for (const p of problems) console.error(`- ${p}`)
  throw new Error(why)
}

function main(): number {
  const setesJson = arg('--setes-api-json')
  const check = process.argv.includes('--check')
  const declArg = arg('--declaration')
  if (!setesJson || (declArg && !check)) {
    throw new Error('uso: make-registry-declaration.ts --setes-api-json <arquivo> [--check [--declaration <arquivo>]]')
  }
  const setes = JSON.parse(fs.readFileSync(setesJson, 'utf8')) as SetesApiDeclarationDoc
  const dirs = siblingDirs(ROOT)
  const setesHead = headOf(dirs.setes)
  if (setes.commit !== setesHead) {
    throw new Error(`o roteador foi lido no setes-api ${String(setes.commit).slice(0, 7)} e a pasta varrida (${dirs.setes}) está em ` +
      `${setesHead.slice(0, 7)} — gere o JSON de novo nesta pasta`)
  }
  const code = readSiblingCode(dirs, setes)
  const unread = siblingCodeProblems(dirs, setes, code)
  if (unread.length) refuse(unread, 'o código das irmãs não foi lido por inteiro — a declaração não é gerada')

  const declFile = declArg ? path.resolve(declArg) : DECLARATION_FILE
  const previous = loadRegistryDeclaration(declFile)
  const source = { 'setes-api': setesHead, 'nfse-api': headOf(dirs.nfse), 'nfe-api': headOf(dirs.nfe), 'setes-app': headOf(dirs.app) }
  const { declaration: doc, problems } = composeDeclaration(siblingCodePairs(code, setes), previous, code.appKeys, source)
  if (problems.length) refuse(problems, 'a composição tem caso que nenhuma decisão cobre — a declaração não é gerada')
  const form = declarationFormProblems(doc)
  if (form.length) refuse(form, 'a declaração composta tem forma errada')

  const derived = doc.consumed.filter(c => c.derivedBy).length
  const commits = Object.entries(source).map(([k, v]) => `${k} ${v.slice(0, 7)}`).join(', ')
  console.log(`do código: ${doc.consumed.length} pares operados (${derived} derivados), ${doc.reserved.length} reservados, ` +
    `${doc.appRouteKeys.length} chaves de rota — ${commits}`)
  if (check) {
    if (comparableDeclaration(previous) !== comparableDeclaration(doc)) {
      console.error(`${path.relative(ROOT, declFile)} difere do que o código das irmãs dá — regere sem --check`)
      return 1
    }
    console.log('a declaração em disco confere com o código das irmãs')
    return 0
  }
  fs.writeFileSync(DECLARATION_FILE, JSON.stringify(doc, null, 2) + '\n', 'utf8')
  console.log(`declaração gravada em ${path.relative(ROOT, DECLARATION_FILE)}`)
  return 0
}

try {
  process.exit(main())
} catch (e) {
  console.error(e instanceof Error ? e.message : e)
  process.exit(1)
}
