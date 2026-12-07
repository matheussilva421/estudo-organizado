# Relatório T02 — Singleton Firebase e sessão de escopo

## Estado da implementação

Implementado no worktree isolado `codex/v1-sync-simplification`. Correções da revisão registradas em commits separados: round 1 `1e660da031a5e18f781cfafa1ce051f518965308`; round 2 em novo commit local. Sem push.

## Contrato

- `openSimpleSession({ services, scope, mode, gate })` retorna `{ scope, db, dispose() }` e reaproveita `initFirebaseServices()`/`observeFirebaseAuth()` existentes.
- `mode` aceita `legacy` ou `simple`; uma sessão por serviço Firebase. `dispose()` invalida callbacks, remove observadores e libera a exclusividade.
- Mudanças de UID avançam `scope.epoch`; callbacks de epoch anterior não alcançam a projeção atual.
- Cache frio/vazio é `unknown`; snapshot do servidor exige metadados explícitos. T02 sempre informa `durable: false`: configuração do SDK, `fromCache` e `persistenceAvailable` injetado não provam durabilidade. Derivação do status durável fica para T03/T04/T07 com evidência apropriada.
- Logout remove listeners e identidade ativa sem modificar `scope.unresolvedIntents`.
- Hooks mínimos no JSDoc: `scope.subscribe({ uid, epoch, onSnapshot, onError })`, `scope.onSnapshot(state)`, `scope.onError(error, identity)` e `scope.onIdentityChange(identity)`.
- Modo simples não é autorizado por gate ou marcador controlável pelo app. Critérios exclusivos: `process.env.NODE_ENV === 'test'`, ou em browser `navigator.webdriver === true` **e** hostname `localhost`, `127.0.0.1` ou `::1`. `gate` permanece parâmetro opcional de metadados sem autoridade. O E2E não instala flag artificial e não passa gate.
- Fluxo legacy não foi alterado.

## Evidências

### RED

Round 1: snapshot de cache com `persistenceAvailable: true` retornava `durable: true`; gate forjado era aceito em runtime não sintético. Ambos falharam antes da correção.

Round 2: `npm run test:unit -- tests/unit/simple-session.test.js` — RED no caso `rejects_forged_gate_on_loopback_without_webdriver`: com `NODE_ENV=production`, hostname loopback, `webdriver=false` e gate forjado, o modo era aceito antes da correção. A correção também remove marcador `window` e autoridade do gate.

### GREEN e regressões

`npm run test:unit -- tests/unit/simple-session.test.js tests/unit/firestore-contracts.test.js tests/unit/firebase-auth-fallback.test.js` — PASS, 3 arquivos, 39/39 testes.

`git diff --check` — PASS (avisos apenas de conversão LF/CRLF do Git no Windows).

### E2E / Emulator

`npm run test:e2e:release -- tests/e2e/simple-session.spec.js` — NOT_RUN, seguindo instrução de encerramento anterior: Chromium não instalado no caminho Playwright e Emulators Auth `127.0.0.1:9099`/Firestore `127.0.0.1:8085` indisponíveis. Nenhum browser ou Emulator iniciado; nenhum backend real acessado. O teste E2E não define marcador de janela e não passa gate; sua ativação requer o `navigator.webdriver` real do Playwright e host loopback.

## Arquivos da rodada 2

- `src/js/sync/simple/session.js`
- `tests/unit/simple-session.test.js`
- `tests/e2e/simple-session.spec.js`
- Este relatório

## Limites

Não houve prova E2E de browser/Auth/Firestore nesta rodada. Durabilidade é deliberadamente desconhecida em T02. O modo simples segue sem integração à produção; fence de produção pertence a T13. Sem push, deploy ou acesso a backend real.
