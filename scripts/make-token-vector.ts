// Gera o VETOR DE CONTRATO do token (auth-api:AUTH.E2.P3.T1; D-AU19): `contract/token-vector.json`.
// Os verificadores dos outros projetos (setes-api:AUTH.E6.P1, fiscal-api:ACESSO.E2.P2, nfe-api:ACESSO.E1.P1, nfse-api:AUTH.E2.P2) provam a
// ACEITAÇÃO contra ele, sem depender de código da auth-api. O par de chaves é gerado AQUI, só para o vetor: a privada nunca é gravada; o
// `kid` 'auth-api-contract-test' é recusado pela auth-api em produção e não deve entrar em nenhuma lista de produção.
// Uso: npm run contract:token
import fs from 'fs'
import path from 'path'
import { generateKeyPairSync } from 'crypto'
import jwt from 'jsonwebtoken'
import { CONTRACT_TEST_KID, JWT_ALGORITHM } from '../src/token/product-token'

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const iat = 1763164800                 // 2025-11-15T00:00:00Z — fixo: o vetor não muda a cada geração além das chaves
const exp = iat + 100 * 365 * 24 * 3600 // validade longa de propósito: o vetor é para teste de forma, não de expiração
const identity = { institutionId: 1, userId: 2, schemaName: 'setes_contrato' }
const sign = (payload: object) => jwt.sign({ ...payload, iat, exp }, privateKey, { algorithm: JWT_ALGORITHM, keyid: CONTRACT_TEST_KID })

const vector = {
  note: 'VETOR DE CONTRATO DO TOKEN DA AUTH-API — SÓ DE TESTE (D-AU19). Par de chaves descartável; nunca aceitar este kid em produção.',
  alg: JWT_ALGORITHM,
  kid: CONTRACT_TEST_KID,
  publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  claims: identity,
  iat,
  exp,
  cases: {
    final_sem_role: { token: sign(identity), expect: 'ACEITAR como token final; perfil/admin vêm da leitura VIVA (D-AU3)' },
    final_com_role_legado: {
      token: sign({ ...identity, role: 'super' }),
      expect: "ACEITAR e IGNORAR o role (D-AU19: transição — o role 'super' do token NUNCA concede nada)",
    },
    selecao: { token: sign({ userId: 2, scope: 'select-institution' }), expect: 'RECUSAR como token final (é token de seleção)' },
    final_sem_iat: {
      token: jwt.sign({ ...identity, exp }, privateKey, { algorithm: JWT_ALGORITHM, keyid: CONTRACT_TEST_KID, noTimestamp: true }),
      expect: 'RECUSAR (sem iat a revogação pela senha seria falha aberta — D-EA7)',
    },
  },
}
const out = path.resolve(__dirname, '..', 'contract', 'token-vector.json')
fs.mkdirSync(path.dirname(out), { recursive: true })
fs.writeFileSync(out, JSON.stringify(vector, null, 2) + '\n', 'utf8')
console.log(`vetor gravado em ${path.relative(process.cwd(), out)} (kid ${CONTRACT_TEST_KID}; privada descartada)`)
