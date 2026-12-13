// Gera o VETOR do texto das views do veredito (auth-api:AUTH.E2.P5; D-AU35): `contract/access-views-vector.json`.
// O texto renderizado com os nomes de PRODUÇÃO (`setes_central`, `auth_api`; o schema de cliente sem qualificador, como a migration do
// setes-api o aplica) e o sha256 de cada comando — o setes-api confere contra ele o que aplica (`setes-api:AUTH.E7.P2.T6`). O teste
// `src/__tests__/access-views.test.ts` regera e compara com o disco.
// Uso: npx tsx scripts/make-access-views-vector.ts      (npm run contract:access-views)
import fs from 'fs'
import path from 'path'
import { accessViewsVector } from '../src/access-views/vector'

const out = path.join(__dirname, '..', 'contract', 'access-views-vector.json')
fs.writeFileSync(out, JSON.stringify(accessViewsVector(), null, 2) + '\n', 'utf8')
console.log(`vetor gravado: ${out}`)
