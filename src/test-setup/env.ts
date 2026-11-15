/**
 * Setup GLOBAL do jest da auth-api (auth-api:AUTH.E2.P3) — molde `setes-api/src/test-setup/jwt-keys.ts` + `scrypt-weight.ts`:
 *  - o par de chaves RS256 de TESTE (gerado uma vez por máquina numa pasta temporária) e o `kid` de teste no ambiente;
 *  - o segredo PRÓPRIO do HMAC dos códigos (D-AU17) — aleatório por processo;
 *  - o scrypt no peso MAIS LEVE da lista aceita (a semântica não muda — o peso vem do VALOR gravado).
 * Nada disto é chave ou segredo de produção.
 */
import fs from 'fs'
import os from 'os'
import path from 'path'
import { generateKeyPairSync, randomBytes } from 'crypto'
import { setCurrentScryptParamsForTests } from '../credential/password'

export const TEST_JWT_DIR = path.join(os.tmpdir(), 'auth-api-jest-jwt-v1')
export const TEST_JWT_KID = 'auth-api-test'

function ensureKey(name: string): string {
  const file = path.join(TEST_JWT_DIR, `${name}.private.pem`)
  if (!fs.existsSync(file)) {
    fs.mkdirSync(TEST_JWT_DIR, { recursive: true })
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
    const tmp = `${file}.${process.pid}.tmp`
    fs.writeFileSync(tmp, privateKey.export({ type: 'pkcs8', format: 'pem' }))
    fs.renameSync(tmp, file)                       // atômico: outro worker nunca lê meia chave
  }
  return file
}

process.env.AUTH_JWT_PRIVATE_KEY_PATH = ensureKey('signer')
process.env.AUTH_JWT_KID = TEST_JWT_KID
process.env.TEST_JWT_OTHER_KEY_PATH = ensureKey('other')   // chave de um "outro" emissor: assinatura válida, kid desconhecido
delete process.env.AUTH_JWT_PUBLIC_KEYS
process.env.AUTH_RESET_CODE_SECRET = randomBytes(32).toString('base64')
setCurrentScryptParamsForTests({ N: 2 ** 14, r: 8, p: 1 })
