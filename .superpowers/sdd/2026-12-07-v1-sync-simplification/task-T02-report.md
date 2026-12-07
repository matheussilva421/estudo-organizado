# Relatório T02 — Singleton Firebase e sessão de escopo

## Resultado

Implementado no worktree isolado `codex/v1-sync-simplification`. A sessão usa `initFirebaseServices()` e `observeFirebaseAuth()` existentes, compartilha o `db` singleton e permite uma sessão ativa por serviço Firebase. O modo `simple` exige injeção explícita `{ testHarness: true }`; a inicialização de produção continua no fluxo legado.

## Contrato entregue

- `openSimpleSession({ services, scope, mode, gate })` retorna `{ scope, db, dispose() }`.
- `mode` aceita somente `legacy` ou `simple`; segunda sessão concorrente é recusada. `dispose()` invalida callbacks, remove observadores e libera a exclusividade.
- Mudanças de UID avançam `scope.epoch`; callbacks capturados por outro UID/epoch não alcançam a projeção atual.
- Snapshot sem metadados suficientes e cache sem documentos resultam em `{ knowledge: 'unknown', records: null }`. Documentos de cache só são marcados `durable` quando a persistência foi configurada com sucesso pelo serviço.
- Logout limpa a identidade ativa e listeners sem alterar `scope.unresolvedIntents`.
- Hooks mínimos documentados no JSDoc: `scope.subscribe({ uid, epoch, onSnapshot, onError })`, `scope.onSnapshot(state)`, `scope.onError(error, identity)` e `scope.onIdentityChange(identity)`.
- Bundle exporta `updateDoc`, `deleteDoc`, `waitForPendingWrites`, `getDocFromServer` e `getDocsFromCache`. `terminate` não foi exportado: a sessão compartilha o Firestore singleton e não é proprietária do ciclo de vida do SDK.

## Evidências

### RED

`npm run test:unit -- tests/unit/simple-session.test.js` inicialmente falhou na importação do módulo ausente (`session.js`), antes da implementação. No primeiro ciclo com a implementação, `cold_offline_never_becomes_empty_remote` falhou porque snapshot vazio do cache foi rotulado `cache`; esse resultado dirigiu a correção para `unknown`.

### GREEN e regressão focada

`npm run test:unit -- tests/unit/simple-session.test.js tests/unit/firestore-contracts.test.js tests/unit/firebase-auth-fallback.test.js` — PASS, 3 arquivos e 36 testes, incluindo os seis casos T02.

`npm run build:firebase` — PASS; bundle gerado por `scripts/build-firebase-bundle.mjs`.

`git diff --check` — PASS; Git apenas avisou sobre conversão LF/CRLF no bundle gerado.

### E2E / Emulator

`npm run test:e2e:release -- tests/e2e/simple-session.spec.js` — NOT_RUN, conforme orientação de encerramento. Chromium não está instalado no caminho esperado pelo Playwright. Auth Emulator `127.0.0.1:9099` e Firestore Emulator `127.0.0.1:8085` também não estavam ativos. Nenhum navegador ou Emulator foi iniciado e nenhum backend real foi acessado.

## Arquivos

- `src/js/firebase/firebase-client.js`
- `scripts/firebase-bundle-entry.js`
- `src/vendor/firebase-client.bundle.js` (gerado pelo build)
- `src/js/sync/simple/session.js`
- `tests/unit/simple-session.test.js`
- `tests/e2e/simple-session.spec.js` (criado; NOT_RUN)

## Autorrevisão e limites

A prova é unitária com doubles de serviços, escopo e callbacks. A execução não demonstra persistência offline/reabertura no navegador nem ciclo Auth/Firestore Emulator. `persistenceAvailable` significa que a configuração de cache persistente do SDK foi inicializada sem erro; não promete retenção contra evicção do navegador. O módulo não escreve dados nem limpa intenções pendentes.

Espaço livre em C: 459.323.756.544 bytes (~459,3 GB) antes e 459.070.881.792 bytes (~459,1 GB) depois; variação global aproximada de 0,25 GB. Não foram criados artefatos volumosos ou removidos temporários. O checkout principal sujo permaneceu intocado.

## Git

Commit local criado após validar este relatório. Sem push, deploy ou acesso remoto.
