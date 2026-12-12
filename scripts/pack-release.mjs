// Gera o PACOTE versionado da auth-api (`auth-api-X.Y.Z.tgz`) — auth-api:AUTH.E2.P4.T5. Molde: `fiscal-api/scripts/pack-release.mjs`
// (D-F221…D-F231 do núcleo; PADROES_BANCO §11 regra 17: número de pacote nunca reaproveitado, pacote de cópia NOVA da tag).
//
// Diferença do molde, de propósito: a cópia da tag nasce por `git clone` numa pasta temporária, não por `git worktree add`. Quem roda este
// script é a sessão do CONSUMIDOR (o setes-api gera o `vendor/auth-api-X.Y.Z.tgz` dele — `setes-api:AUTH.E7.P1`), e ela não escreve no
// repositório da auth-api (D-GP55): o `clone` só LÊ o repositório; a worktree gravaria o registro dela em `.git/worktrees`. Pelo mesmo
// motivo a suíte roda NA CÓPIA (os testes da auth-api não leem pasta irmã — regra 17), nunca na pasta de onde o script foi chamado.
//
// ⚠️ Conhecimento negativo herdado do núcleo (npm 10.5.0): (1) `npm pack` roda o `prepare` na pasta onde roda — a auth-api não tem
// `prepare`, e o build é um passo explícito daqui, na cópia; (2) o `npm pack` não normaliza o fim de linha — o `.gitattributes` fixa LF em
// tudo e o `tsconfig.build.json` fixa `newLine: lf`, e a cópia é sempre NOVA.
//
// Uso (de QUALQUER pasta; nada fora da pasta de saída é gravado):
//   node <auth-api>/scripts/pack-release.mjs <tag vX.Y.Z[-frente.N]> <pasta-de-saída>
// Saída: o arquivo, a versão, a tag, o commit e o sha512 (`integrity` que o lock do consumidor grava).
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, mkdirSync, existsSync, mkdtempSync, rmSync, copyFileSync, constants as fsConstants } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const NAME = 'auth-api'

class Refused extends Error {}
// `throw`, nunca `process.exit` — o `finally` que apaga a cópia temporária tem de rodar
const fail = (msg) => { throw new Refused(msg) }
// no Windows o `npm` é um .cmd e o node só o abre com `shell` — que junta os argumentos SEM aspas: argumento com espaço ou símbolo do
// shell é recusado em vez de partido em dois
const run = (cmd, args, cwd, stdio = 'pipe') => {
  const shell = process.platform === 'win32' && cmd === 'npm'
  if (shell && args.some(a => /[\s"'&|<>^%]/.test(a))) fail(`argumento com espaço ou símbolo do shell: ${JSON.stringify(args)}`)
  return execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio, shell })
}
const git = (cwd, ...a) => run('git', a, cwd).trim()

function main() {
  const [tag, out] = process.argv.slice(2)
  // semver sem zero à esquerda; rascunho por iteração = <frente>.<n> (letra primeiro, iteração ≥ 1) — D-F226 do núcleo
  if (!tag || !/^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[a-z][0-9a-z]*\.[1-9]\d*)?$/.test(tag) || !out) {
    fail('uso: node scripts/pack-release.mjs vX.Y.Z[-frente.N] <pasta-de-saída>')
  }

  // o repositório é o do PRÓPRIO script (não a pasta atual, que é a do consumidor)
  const repo = git(path.dirname(fileURLToPath(import.meta.url)), 'rev-parse', '--show-toplevel')
  let commit
  try { commit = git(repo, 'rev-parse', '--verify', `refs/tags/${tag}^{commit}`) } catch { fail(`a tag ${tag} não existe em ${repo}`) }

  // tudo o que pode recusar barato recusa ANTES de criar qualquer coisa
  const dest = path.resolve(out)
  const version = tag.slice(1)
  const file = path.join(dest, `${NAME}-${version}.tgz`)
  if (existsSync(file)) fail(`já existe ${file} — um pacote publicado nunca é regravado (versão nova = número novo)`)

  const work = mkdtempSync(path.join(tmpdir(), `${NAME}-${tag}-`))
  const copy = path.join(work, NAME)
  const staging = path.join(work, 'pacote')
  const cleanup = () => rmSync(work, { recursive: true, force: true })
  // Ctrl+C no meio do `npm ci` também limpa (kill forçado não roda nada: sobra a pasta `auth-api-vX.Y.Z-*` em %TEMP%, sem efeito no repositório)
  const onSignal = (sig) => { cleanup(); console.error(`[pack-release] INTERROMPIDO (${sig}) — nada foi gravado na saída`); process.exit(130) }
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.once(sig, onSignal)
  try {
    // cópia NOVA da tag: `--no-local` copia os objetos (sem hardlink nos arquivos do repositório de origem); `--branch <tag>` destaca nela
    git(work, 'clone', '--quiet', '--no-local', '--no-hardlinks', '--branch', tag, '--', repo, copy)
    if (git(copy, 'rev-parse', 'HEAD') !== commit) fail(`a cópia não está no commit da tag ${tag}`)
    const pkg = JSON.parse(readFileSync(path.join(copy, 'package.json'), 'utf8'))
    if (pkg.name !== NAME) fail(`a tag ${tag} não é da auth-api (package.json = ${pkg.name})`)
    if (pkg.version !== version) fail(`a tag ${tag} aponta para um package.json com a versão ${pkg.version}`)

    run('npm', ['ci', '--no-audit', '--no-fund'], copy, ['ignore', 'ignore', 'inherit'])
    // a suíte de unidade VERDE no commit da tag é condição do pacote (molde D-F229), rodada na cópia
    try { run('npm', ['test'], copy, ['ignore', 'ignore', 'inherit']) } catch { fail(`a suíte da auth-api FALHOU no commit da tag ${tag} — nada foi empacotado`) }
    run('npm', ['run', 'build'], copy, ['ignore', 'ignore', 'inherit'])
    mkdirSync(staging)
    // empacota DENTRO da pasta temporária; a saída só recebe o arquivo depois de TODAS as conferências
    run('npm', ['pack', '--pack-destination', path.relative(copy, staging)], copy, ['ignore', 'ignore', 'inherit'])
    if (git(copy, 'status', '--porcelain') !== '') fail('o build sujou a cópia da tag (arquivo gerado fora do .gitignore?) — investigar')
    const staged = path.join(staging, `${NAME}-${version}.tgz`)
    if (!existsSync(staged)) fail(`o npm pack não gerou ${NAME}-${version}.tgz`)

    const bytes = readFileSync(staged)
    mkdirSync(dest, { recursive: true })
    if (existsSync(file)) fail(`já existe ${file} — alguém gravou enquanto o pacote era gerado`)
    copyFileSync(staged, file, fsConstants.COPYFILE_EXCL)
    console.log(JSON.stringify({
      file,
      version,
      tag,
      commit,
      integrity: 'sha512-' + createHash('sha512').update(bytes).digest('base64'),
      bytes: bytes.length,
    }, null, 2))
  } finally {
    for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.removeListener(sig, onSignal)
    cleanup()
  }
}

try {
  main()
} catch (e) {
  console.error(`[pack-release] RECUSADO: ${e instanceof Refused ? e.message : (e && e.message) || e}`)
  process.exitCode = 1
}
