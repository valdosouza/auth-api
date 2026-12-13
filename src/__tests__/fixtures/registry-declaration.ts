// A DECLARAÇÃO FIXA de teste do registro (auth-api:AUTH.E2.P4, mudanças 4 e 6): até o P6 a auth-api não tem fonte da declaração (o que o
// código opera) — os testes injetam esta. Recorte do que o setes-api opera @ `aa94dc0` (`consumedPrivileges()`, `RESERVED_PRIVILEGES`,
// `APP_INTERFACE_ROUTE_KEYS`) nas interfaces que os testes portados usam; não é a lista inteira.
import type { RegistryDeclaration, ConsumedPrivilege, ReservedPrivilege } from '../../registry/registry-guard'

const api = (i: string, p: ConsumedPrivilege['privilege'], where = 'guarda por roteador (D-PV2)'): ConsumedPrivilege =>
  ({ interface: i, privilege: p, consumers: ['api'], where })

export const TEST_CONSUMED: readonly ConsumedPrivilege[] = Object.freeze([
  api('settlements', 'INSERIR'), api('settlements', 'EXCLUIR'), api('settlements', 'VISUALIZAR'),
  { interface: 'settlements', privilege: 'ALTERAR', consumers: ['api', 'app'], where: 'app: trocar a cobrança da Baixa (C1)' },
  { interface: 'settlements', privilege: 'DESCONTO', consumers: ['api'], where: 'política do desconto acima do teto (D-G32)' },
  api('order-returns', 'INSERIR'), api('order-returns', 'ALTERAR'), api('order-returns', 'EXCLUIR'), api('order-returns', 'VISUALIZAR'),
  api('order-returns', 'FATURAR'), api('order-returns', 'TRANSMITIR'), api('order-returns', 'CONSULTAR'), api('order-returns', 'CANCELAR'),
  api('orders', 'IMPRIMIR', 'guarda pelo RAMO do pedido (vw_order_interface)'),
  { interface: 'service-orders', privilege: 'IMPRIMIR', consumers: ['api'], where: 'guarda pelo RAMO do pedido', absentBy: 'A-PV12: sem PDF' },
  api('merchandise', 'CATALOGAR', 'guarda por roteador (D-PV2): POST /api/merchandise/brands'),
  api('customers', 'INSERIR'), api('customers', 'ALTERAR'), api('customers', 'EXCLUIR'), api('customers', 'VISUALIZAR'),
  api('partnerships', 'ALTERAR'), api('partnerships', 'VISUALIZAR'),
])

export const TEST_RESERVED: readonly ReservedPrivilege[] = Object.freeze([
  { interface: 'institutions', privilege: 'INSERIR', reason: 'D-PV3/A-PV3: o CRUD das telas do Super fica no catálogo' },
  { interface: 'institutions', privilege: 'EXCLUIR', reason: 'D-PV3/A-PV3: o CRUD das telas do Super fica no catálogo' },
])

export const TEST_APP_ROUTE_KEYS: readonly string[] = Object.freeze(['customers', 'settlements', 'institutions', 'interfaces', 'privileges', 'users'])

export const TEST_DECLARATION: RegistryDeclaration = Object.freeze({
  consumed: TEST_CONSUMED, reserved: TEST_RESERVED, appRouteKeys: TEST_APP_ROUTE_KEYS,
})
