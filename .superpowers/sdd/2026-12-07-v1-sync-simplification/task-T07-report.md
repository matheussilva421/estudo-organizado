# Relatório T07 — Indicador único desacoplado da UI

## Resultado

Implementado o reducer puro `deriveSimpleStatus` em `src/js/sync/simple/status.js`, com os quatro estados diários contratados. A confirmação de servidor exige simultaneamente completude, `serverConfirmed === true` e ausência de writes pendentes; cache sem pendências não se torna sincronizado. Erro/conflito prevalece sobre trabalho ativo; sem prova de persistência local ou confirmação, o estado é atenção.

`renderSyncIndicator(model)` foi exportado de `src/js/sync/sync-status-ui.js`. Atualiza somente o texto e atributos acessíveis da região `#sync-pill-label` / `#sync-pill`; não chama renderer de conteúdo. O fluxo legado continua padrão e inicializado pelo módulo existente. Não foi necessário adaptar `save-status.js`, `components.js` ou `interaction-state.js`.

## TDD e verificações

- **RED:** `npm run test:unit -- tests/unit/simple-status.test.js` falhou antes da implementação ao não resolver o módulo `simple/status.js` ausente.
- **GREEN focado:** `npm run test:unit -- tests/unit/simple-status.test.js` — PASS, 7/7.
- **Regressão focada:** `npm run test:unit -- tests/unit/simple-status.test.js tests/unit/save-status.test.js tests/unit/v1-next-status.test.js` — PASS, 3 arquivos, 36/36.
- **Sintaxe:** `node --check` para `tests/e2e/simple-ui.spec.js`, `src/js/sync/simple/status.js` e `src/js/sync/sync-status-ui.js` — PASS.
- **Diff:** `git diff --check` — PASS antes do staging.
- **E2E:** `tests/e2e/simple-ui.spec.js` contém cenário de progresso/offline/rejeição preservando edição/foco/conteúdo e navegando; está marcado `test.skip` conforme escopo “skeleton NOT_RUN”. Browser não foi iniciado; sem alegação de execução E2E.

## Arquivos e limites

- `src/js/sync/simple/status.js`
- `src/js/sync/sync-status-ui.js`
- `tests/unit/simple-status.test.js`
- `tests/e2e/simple-ui.spec.js`
- O hook pré-commit aceito fez bump de cache `10.30 → 10.31` em `src/index.html`, `src/sw.js`, `src/js/sync/sync-diagnostic.js` e `tests/unit/css-architecture.test.js`; essas atualizações foram incluídas no commit.

Unidade E2E ainda depende da integração do harness simples à UI; o teste está intencionalmente skipped. Estados simples não foram ligados a eventos de produção, pois T02–T06 mantêm o modo simples restrito ao harness e o fluxo legado como padrão.

## Estado do checkout e armazenamento

- Worktree: `C:\Projetos\estudo-organizado\.worktrees\v1-sync-simplification`.
- Branch: `codex/v1-sync-simplification`; HEAD antes do T07 `6fe8af91`; `git status` reportava 17 commits à frente de `origin/main` (a conversa indicou 14; registrado aqui conforme o estado medido, sem ampliar o escopo).
- Espaço livre em C: início `438,431,924,224` bytes; após implementação/testes `438,035,681,280` bytes. Nenhum build, download, temporário volumoso ou arquivo de dados foi produzido.
- Nenhuma alteração no checkout principal, backend real, Rules, deploy ou remoto.
- Commit local: `feat(ui): isolate four sync states from content`.
