// A FONTE da declaração do registro (auth-api:AUTH.E2.P4, mudança 6). **Suposição marcada da ficha**: até o `auth-api:AUTH.E2.P6` não
// há fonte (o que o código dos produtos opera — hoje `consumedPrivileges()`, `RESERVED_PRIVILEGES` e `APP_INTERFACE_ROUTE_KEYS` do
// setes-api); o escritor do registro RECUSA com 503 `REGISTRY_DECLARATION_MISSING` — nunca declaração vazia, que deixaria o Super tirar
// do catálogo um par que o código opera. Os testes injetam uma declaração FIXA (`setRegistryDeclaration`); o P6 troca o corpo de
// `registryDeclaration()` pela fonte publicada, sem mudar quem chama.
import { RegistryDeclaration, assertRegistryDeclaration } from './registry-guard'

let injected: RegistryDeclaration | null = null

/** Só testes (e o P6, até a fonte publicada): a declaração que o escritor usa. `null` volta à falta. */
export function setRegistryDeclaration(decl: RegistryDeclaration | null): void {
  injected = decl
}

/** A declaração vigente, ou 503 `REGISTRY_DECLARATION_MISSING`. */
export function registryDeclaration(): RegistryDeclaration {
  return assertRegistryDeclaration(injected)
}
