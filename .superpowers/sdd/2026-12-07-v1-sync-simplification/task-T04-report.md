# Task T04 — Projeção incremental e completude

## Resultado

Implementado `src/js/sync/simple/projection.js` com projeções imutáveis por UID/geração, aplicação incremental por kind/ID, estado de completude e captura recusada quando a completude não foi provada. O contrato Delta do repositório T03 foi conferido e já corresponde ao brief; `repository.js` não precisou de alteração.

O baseline offline só comprova completude depois que cada kind esperado entrega seu snapshot de cache e o conjunto exato de IDs e conteúdos coincide com a evidência explícita do baseline. Metadados desconhecidos e erros não aplicam mudanças de domínio. Remoções invalidam a evidência e só alteram o kind correspondente. O adaptador de view é mínimo, preserva UI/operação local e não materializa eventos derivados.

## RED/GREEN e verificações

- **RED:** `npm run test:unit -- tests/unit/simple-projection.test.js` falhou primeiro por erro de sintaxe no próprio teste; corrigida a sintaxe, falhou como esperado porque `projection.js` ainda não existia.
- **GREEN:** `npm run test:unit -- tests/unit/simple-projection.test.js` — PASS, 9/9.
- **Regressão focada:** `npm run test:unit -- tests/unit/simple-projection.test.js tests/unit/simple-repository.test.js tests/unit/simple-session.test.js` — PASS, 3 arquivos, 33/33.
- **E2E:** `npm run test:e2e:release -- tests/e2e/simple-multidevice.spec.js` — **NOT_RUN**: Playwright não encontrou o executável Chromium configurado; a execução foi encerrada sem instalar browser. O spec sintético permanece sem enfraquecimento.
- **Diff:** `git diff --cached --check` — PASS antes do commit; `git diff HEAD^ HEAD --check` — PASS após o commit.

## Arquivos

- `src/js/sync/simple/projection.js` — construtor documentado, `applyDelta`, `getCompleteness`, `toViewState`, `captureConsistentState`.
- `tests/unit/simple-projection.test.js` — nove casos cobrindo unknown/cache, partial, metadados, remoção, idempotência, baseline/evicção, isolamento, recusa e pureza.
- `tests/e2e/simple-multidevice.spec.js` — dois contextos sintéticos isolados no browser.

## Hook de commit

O pre-commit aplicou o bump automático de cache de `10.23` para `10.24`, atualizado em `src/index.html`, `src/sw.js`, `src/js/sync/sync-diagnostic.js` e `tests/unit/css-architecture.test.js`. Essas mudanças foram aceitas e incluídas no commit; nenhum teste adicional do hook foi executado.

## Limitações e autocorreção

- E2E browser continua sem execução por ausência do Chromium local.
- `toViewState` só adapta coleções de topo que já são arrays no estado local; semântica de domínio, transformações aninhadas e eventos derivados permanecem para T05.
- A prova de baseline é evidência fornecida explicitamente pelo chamador e validada contra snapshots de cache; criar/persistir esse manifesto fora da projeção não faz parte de T04.
- Revisão técnica local: escopo UID/geração validado em cada delta; dados entrantes e capturados são copiados; metadados sem `docChanges` não alteram domínio; operações não fazem I/O nem escrevem no repositório; erro ou `fromCache: null` não transforma ausência em vazio.
