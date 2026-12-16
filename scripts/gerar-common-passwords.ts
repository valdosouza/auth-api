// =====================================================================================================================================
// Gera a lista de senhas comuns da política de senha (D-EA5/A-EA9/D-EA36; na auth-api desde o AUTH.E2.P7.T12, D-AU53):
//   data/common-passwords.txt  (lida por `src/credential/password-policy.ts`; o boot recusa subir sem ela)
//   <setes-app>/packages/setes_validators/lib/src/common_passwords.g.dart  (a CÓPIA do app — o teste Dart confere entrada por entrada)
// A montagem é de `scripts/common-passwords-build.ts` (funções puras). A fonte SecLists é baixada só com o "vai" do Valdo e nunca vai ao
// repositório; o SHA-256 fixo decide. A pasta do app é OBRIGATÓRIA: rode com uma pasta temporária e mande a cópia à sessão do app (D-GP55).
// Uso: npx tsx scripts/gerar-common-passwords.ts <caminho do 10k-most-common.txt> <pasta do setes-app>
// =====================================================================================================================================
import fs from 'fs'
import path from 'path'
import { generatorArgs, assertSeclistsSha256, commonEntries, commonPasswordsTxt, commonPasswordsDart } from './common-passwords-build'

function main() {
  const { seclists, app } = generatorArgs(process.argv.slice(2))
  // a pasta do app é OBRIGATÓRIA e conferida ANTES de gravar qualquer coisa (gate S15 do P7): sem ela, nada sai
  const dartFile = path.join(app, 'packages', 'setes_validators', 'lib', 'src', 'common_passwords.g.dart')
  if (!fs.existsSync(path.dirname(dartFile))) {
    throw new Error(`setes-app não encontrado em ${app} (falta packages/setes_validators/lib/src) — nada gravado`)
  }
  const raw = fs.readFileSync(seclists)
  assertSeclistsSha256(raw)

  const root = path.resolve(__dirname, '..')
  const br = fs.readFileSync(path.join(root, 'data', 'common-passwords-br.txt'), 'utf-8')
  const out = commonEntries(raw.toString('utf-8'), br)
  fs.writeFileSync(path.join(root, 'data', 'common-passwords.txt'), commonPasswordsTxt(out), 'utf-8')
  console.log(`[common-passwords] ${out.length} entradas → data/common-passwords.txt`)

  fs.writeFileSync(dartFile, commonPasswordsDart(out), 'utf-8')
  console.log(`[common-passwords] cópia Dart → ${dartFile}`)
}

try {
  main()
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(1)
}
