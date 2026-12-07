# Relatório T02 — Singleton Firebase e sessão de escopo

## Resultado

Implementado no worktree isolado `codex/v1-sync-simplification`. Esta correção round 1 parte do commit T02 `6f5f662c4bb8df10b8b5d53fac5641ac056b5e05` e elimina duas inferências inseguras identificadas na revisão.

## Contrato entregue

- `openSimpleSession({ services, scope, mode, gate })` retorna `{ scope, db, dispose() }` e reaproveita `initFirebaseServices()`/`observeFirebaseAuth()` existentes.
- `mode` aceita somente `legacy` ou `simple`; a sessão é exclusiva por serviço Firebase. `dispose()` invalida callbacks, remove observadores e libera a exclusividade.
- Mudanças de UID avançam `scope.epoch`; callbacks capturados por outro UID/epoch não alcançam a projeção atual.
- Cache frio/vazio permanece `unknown`; snapshot do servidor só é conhecido com metadados explícitos.
- **Durabilidade:** T02 sempre reporta `durable: false`. Nem `fromCache`, nem configuração do cache persistente, nem um campo injetado `persistenceAvailable` promovem o estado. `firebase-client.js` não expõe mais esse sinal de configuração como prova de persistência. A derivação de estado durável fica para T03/T04/T07, com evidência própria.
- **Ativação:** `mode: 'simple'` requer `gate.testHarness === true` e runtime sintético verificável: `NODE_ENV=test`, ou hostname loopback com `window.__ESTUDO_SIMPLE_SYNC_HARNESS__ === 'estudo-simple-sync-harness-v1'`. O E2E instala o marcador via `page.addInitScript` antes de importar a sessão. Ambiente normal/non-loopback recusa até gate forjado.
- Logout remove listeners e limpa a identidade ativa sem alterar `scope.unresolvedIntents`.
- Hooks mínimos documentados no JSDoc: `scope.subscribe({ uid, epoch, onSnapshot, onError })`, `scope.onSnapshot(state)`, `scope.onError(error, identity)` e `scope.onIdentityChange(identity)`.
- A sessão não escreve dados nem cria uma segunda fila.

## Evidências

### RED

Round original: `npm run test:unit -- tests/unit/simple-session.test.js` falhou porque `session.js` ainda não existia; durante o primeiro ciclo, `cold_offline_never_becomes_empty_remote` também detectou snapshot vazio de cache incorretamente classificado.

Round 1: após adicionar as regressões, `npm run test:unit -- tests/unit/simple-session.test.js` falhou nos dois casos esperados:

- `cache_snapshot_config_alone_is_not_durable`: recebeu `durable: true` após configuração de persistência.
- `rejects_forged_simple_gate_outside_synthetic_runtime`: o gate arbitrário foi aceito em domínio não-loopback.

### GREEN e regressões

`npm run test:unit -- tests/unit/simple-session.test.js` — PASS, 8/8.

`npm run test:unit -- tests/unit/simple-session.test.js tests/unit/firestore-contracts.test.js tests/unit/firebase-auth-fallback.test.js` — PASS, 3 arquivos e 38/38 testes.

`git diff --check` — PASS.

`npm run build:firebase` — PASS no T02 original; esta correção não alterou `scripts/firebase-bundle-entry.js` nem o bundle SDK gerado.

### E2E / Emulator

`npm run test:e2e:release -- tests/e2e/simple-session.spec.js` — NOT_RUN. O Chromium esperado pelo Playwright não está instalado; Auth Emulator `127.0.0.1:9099` e Firestore Emulator `127.0.0.1:8085` não estavam ativos. Não iniciei browser/Emulator nesta rodada e nenhum backend real foi acessado.

## Arquivos desta correção

- `src/js/firebase/firebase-client.js`
- `src/js/sync/simple/session.js`
- `tests/unit/simple-session.test.js`
- `tests/e2e/simple-session.spec.js`
- Este relatório

## Autorrevisão e limites

A sessão deliberadamente nunca afirma durabilidade em T02. A persistência offline/reabertura no navegador e a ativação com Auth/Firestore Emulator permanecem sem prova E2E. O modo simples não foi integrado ao fluxo de produção e continua protegido pelo gate de runtime sintético. Não houve mudanças no fluxo legado, push, deploy ou acesso a backend real.

## Git

Correção registrada em novo commit local, separado do T02 original. Sem push.
