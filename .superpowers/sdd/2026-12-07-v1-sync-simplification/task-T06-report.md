# Task T06 — Reta Final e operações em lote

## Status

**IMPLEMENTED; unit VERIFIED; E2E/Emulator NOT_RUN.** Commit local no worktree `codex/v1-sync-simplification`; sem alteração no checkout principal, push, deploy ou backend real.

## Entrega

- `src/js/sync/simple/reta-final.js`: valida payload V1/V2 com os validadores existentes, limita importações novas a 256 blocos, verifica IDs/referências e constrói comandos atômicos para o plano e documentos de blocos. Rejeições não incluem writes; exclusão emite delete real do documento de planejamento. Eventos/sessões e histórico não são incluídos na propriedade do plano.
- Para lotes acima de 500 escritas ou 9 MiB, devolve `domainPublication` com IDs/hash/manifesto estáveis, comandos de staging, confirmação por digest antes da ativação atômica, abort do staging e limpeza posterior de blocos substituídos.
- `src/js/views/reta-final-import.js`: valida antes de abrir/confirmar o fluxo de importação, sem trocar o publicador legado.
- `tests/unit/simple-reta-final.test.js`: oito casos exigidos, incluindo invalidação em replace, limite sem mutação, plano existente acima de 256 blocos, histórico, interrupção, não ressurreição e IDs determinísticos.
- Scaffolds: `tests/e2e/simple-reta-final.spec.js` para A→delete→B/reload/segundo cliente com projeção sintética; `tests/emulator/simple-reta-final.test.js` para publicação, regras, leitura subsequente por segundo contexto e isolamento de UID.

## Verificações

- RED: teste focado inicialmente falhou porque o módulo ainda não existia; após implementação, as oito invariantes passaram.
- PASS `npm run test:unit -- tests/unit/simple-reta-final.test.js`: 8/8.
- PASS `npm run test:unit -- tests/unit/simple-reta-final.test.js tests/unit/reta-final-import-view.test.js tests/unit/reta-final-portable.test.js tests/unit/reta-final-core.test.js tests/unit/reta-final-commit.test.js tests/unit/reta-final-draft-store.test.js tests/unit/reta-final-history-store.test.js`: 7 arquivos, 108/108.
- PASS `npm run test:unit -- tests/unit/simple-reta-final.test.js tests/unit/reta-final-import-view.test.js tests/unit/reta-final-portable.test.js`: 3 arquivos, 24/24.
- **NOT_RUN E2E** `npm run test:e2e:release -- tests/e2e/simple-reta-final.spec.js`: execução iniciada, mas não produziu resultado antes de ser interrompida pelo usuário. O scaffold não foi aprovado como E2E.
- **NOT_RUN Emulator** `npm run test:rules -- tests/emulator/simple-reta-final.test.js`: sem `FIRESTORE_EMULATOR_HOST`; Vitest marcou o caso skipped (1 teste, 1 skipped). Nenhuma alegação de validação de Rules.
- `git diff --check`: PASS antes das últimas edições de relatório/scaffold; repetir imediatamente antes do commit.

## Limitações

- A publicação por estágios exige que o chamador aguarde confirmações com os digests esperados e só então submeta o comando retornado por `afterStagesConfirmed`. A limpeza de registros antigos é uma etapa posterior à ativação e pode ficar pendente sem tornar o plano parcial visível.
- O teste `stable_block_event_ids` verifica repetibilidade de IDs dos blocos importados e ausência de writes de eventos. A geração local de IDs para eventos derivados não foi alterada nem validada nesta tarefa; esse requisito permanece pendente.
- E2E e Emulator precisam ser executados em ambientes com Chromium e Firestore Emulator disponíveis; os scaffolds ainda não comprovam sincronização real entre dispositivos.
- Espaço livre C: observado em aproximadamente 410 GiB durante o trabalho. Foram criados apenas arquivos de código, testes e este relatório; nenhum banco, download ou artefato de build volumoso.

## Git

- Branch: `codex/v1-sync-simplification`, inicialmente 13 commits à frente de `origin/main` (estado esperado por T01–T05).
- Commit local: `feat(sync): preserve coherent plan import and replacement`.
