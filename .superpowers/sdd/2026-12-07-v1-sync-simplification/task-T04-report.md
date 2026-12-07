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

## Correção T04 — round 1/5

- **P1 RED:** adicionado `error_then_unknown_metadata_keeps_capture_blocked_until_server_recovery`; falhou antes da correção porque `error → fromCache:null` devolvia `complete: true`.
- **P1 GREEN:** erro invalida a prova de servidor de todos os kinds esperados e permanece registrado através de metadados desconhecidos/cache. A prova só se recompõe quando todos os kinds entregam snapshots de servidor sem pendências; a captura fica recusada até então.
- **Unit focado:** `npm run test:unit -- tests/unit/simple-projection.test.js` — PASS, 10/10.
- **Regressão focada:** `npm run test:unit -- tests/unit/simple-projection.test.js tests/unit/simple-repository.test.js tests/unit/simple-session.test.js` — PASS, 3 arquivos, 34/34.
- **E2E:** spec reescrito para três `BrowserContext`s Playwright separados, com transporte sintético compartilhado: dois clientes convergem por delta próprio pendente/ACK e delta externo, exercitam first access sem cache e baseline/cache parcial offline, e o terceiro UID fica isolado. **NOT_RUN** nesta máquina: o executável configurado (`C:\Users\slvma\AppData\Local\Packages\openai.codex_2p2nqsd0c76g0\AC\#!sandbox.{712b6dc2-d4a0-4e26-a956-c7d9542acb3e}\ms-playwright\chromium-1255\chrome-win64\chrome.exe`) não existe. O spec verifica o caminho e faz skip explícito; não houve instalação/download do Chromium.
- **Diff/sintaxe:** `git diff --check` — PASS; `node --check tests/e2e/simple-multidevice.spec.js` — PASS. A tentativa Playwright foi interrompida antes de obter resultado por Chromium ausente; portanto permanece **NOT_RUN**, não PASS.
- **E2E de round 1:** **NOT_RUN**; caminho Chromium verificado com `Test-Path` retornou `False`. Não foi aguardada nova instalação ou execução de browser.
- **Commit da correção:** `5d1b8848 fix(sync): retain incomplete state after listener errors` (local, sem push).
- **Hook de round 1:** aplicou bump automático de cache `10.24` → `10.25` em `src/index.html`, `src/sw.js`, `src/js/sync/sync-diagnostic.js` e `tests/unit/css-architecture.test.js`; alterações incluídas no commit. `git diff HEAD^ HEAD --check` — PASS.

## Limitações e autocorreção

- E2E browser continua sem execução por ausência do Chromium local; cobertura sintética está preparada em contextos de navegador independentes para ambiente com Chromium.
- `toViewState` só adapta coleções de topo que já são arrays no estado local; semântica de domínio, transformações aninhadas e eventos derivados permanecem para T05.
- A prova de baseline é evidência fornecida explicitamente pelo chamador e validada contra snapshots de cache; criar/persistir esse manifesto fora da projeção não faz parte de T04.
- Revisão técnica local: escopo UID/geração validado em cada delta; dados entrantes e capturados são copiados; metadados sem `docChanges` não alteram domínio; operações não fazem I/O nem escrevem no repositório; erro ou `fromCache: null` não transforma ausência em vazio.
