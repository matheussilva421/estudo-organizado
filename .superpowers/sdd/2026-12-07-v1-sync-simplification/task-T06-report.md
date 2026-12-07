# Task T06 — Reta Final e operações em lote

## Status

**Implementado; testes unitários relacionados PASS; E2E e Emulator NOT_RUN.** Alterações locais no worktree `codex/v1-sync-simplification`; sem push, deploy ou backend real.

## Entrega

- `src/js/sync/simple/reta-final.js` valida imports V1/V2 antes de gerar comandos, aplica o limite de 256 blocos para novas importações e preserva planos preexistentes maiores. Constrói comandos coerentes para planejamento e blocos; exclusão usa delete real; sessões, eventos existentes e histórico não pertencentes ao plano não são apagados.
- Publicações acima do limite de batch usam manifesto e documentos em `publicationStaging`, isolados dos kinds projetados e assinados pelo domínio. A ativação exige recibos confirmados e leitura/verificação do manifesto e de cada estágio; promove blocos e ponteiro atomicamente e só emite `delete` para o staging. Abort descarta staging. A limpeza de blocos substituídos ocorre após a ativação.
- IDs derivados de eventos são determinísticos por `planId` e `blockId`; materialização simple preserva IDs/blocos e evita duplicação após retry/reload, sem alterar geração de IDs no modo legado.
- `projection.js` rejeita kinds não projetados e omite `publicationStaging` da view local. `repository.js` permite escrita do staging, mas não assinatura ou projeção como domínio.
- `views/reta-final-import.js` valida antes de mutar o fluxo legado. Scaffolds reais foram adicionados para E2E e Firestore Emulator com troca A→delete→B, reload/segundo cliente e Rules.

## Verificações

- PASS `npm run test:unit -- tests/unit/simple-reta-final.test.js tests/unit/reta-final-import-view.test.js tests/unit/reta-final-portable.test.js`: 3 arquivos, 26/26 testes.
- Os unitários cobrem os oito casos exigidos, IDs de eventos estáveis após retry/reload e isolamento de `publicationStaging` da projeção, view e subscribe de domínio.
- **NOT_RUN E2E**: scaffold presente em `tests/e2e/simple-reta-final.spec.js`; não executado nesta rodada focada, portanto reload e segundo cliente não foram validados no navegador.
- **NOT_RUN Emulator**: scaffold presente em `tests/emulator/simple-reta-final.test.js`; `FIRESTORE_EMULATOR_HOST` não está configurado. As Rules e sincronização entre clientes não foram verificadas em Emulator.
- PASS `git diff --check` nesta rodada.

## Limitações e riscos

- O chamador deve persistir todos os comandos de stage e o manifesto, coletar recibos confirmados com digests correspondentes, fornecer leitor staged e submeter o comando de ativação retornado. A leitura/validação é assíncrona por natureza.
- A promoção permanece atômica em um batch Firestore e é rejeitada se exceder os limites; cenários de Emulator/E2E permanecem sem validação nesta rodada.

## Git e higiene

- Branch `codex/v1-sync-simplification`; mudanças sobre o commit T06 local anterior, sem modificar o checkout principal.
- Sem artefatos volumosos, banco copiado, temporários removidos ou dados alterados.
- Commit local: `fix(sync): isolate reta final publication staging`. O hook aceito atualizou o cache de 10.28 para 10.29.

## Correção T06 — round 2

- O fluxo real de `ensureRetaFinalBlocoEvento` agora passa `planId` e `bloco.id` para `deriveRetaFinalEventId`; o ID legado via `uid()` continua quando não há `planId`. O teste do call site valida o mesmo ID após reconstruir/recarregar o estado.
- `firestore.rules` reconhece `publicationStaging` na allowlist e restringe staging do namespace simple ao proprietário e à geração ativa indicada por `v1SimpleControl/current` (`schemaVersion: 1`, `generationId`, `state: active`). Manifesto e estágio têm chaves e limites próprios. A regra é candidata local e não foi publicada.
- O scaffold Emulator carrega `firestore.rules`, semeia controle sintético ativo e verifica rejeição de staging malformado, geração inativa e outro usuário.
- PASS `npm run test:unit -- tests/unit/simple-reta-final.test.js tests/unit/reta-final-start-timer.test.js`: 2 arquivos, 23/23.
- **NOT_RUN Emulator/Rules** `npm run test:rules -- tests/emulator/simple-reta-final.test.js`: Vitest marcou 1 teste como skipped porque `FIRESTORE_EMULATOR_HOST` não está configurado; portanto a sintaxe/avaliação das Rules candidatas ainda não foi exercitada pelo Emulator.
- `git diff --check` e commit local desta correção registrados após a validação final.
- Hook de pre-commit aceito: bump automático do cache 10.29 → 10.30, incluído no commit.
- Limitação: a regra candidata pressupõe o documento `v1SimpleControl/current` no formato usado pelo scaffold; não foi validado contra backend nem Rules publicadas.

## Correção T06 — round 3

- Removido `publicationStaging` das allowlists e `typeMatches` de `v1SyncNamespaces`; o kind permanece apenas no namespace simple, fora da projeção e das assinaturas de domínio.
- `v1SimpleControl/current` agora é legível pelo owner; create/update exigem custom claim autenticada `admin == true`. Create inicia em `legacy`; updates só aceitam `legacy → maintenance → simple`, preservando `schemaVersion` e `generationId`; delete é negado. O cliente comum não provisiona nem promove o controle.
- A criação real do control é uma etapa administrativa de T13/T15; o app não faz auto-provisionamento. A regra do namespace simple exige o estado `simple` e a mesma geração do control.
- O scaffold Emulator usa o arquivo local `firestore.rules` e cobre: owner sem control não grava staging nem cria/promove control; operador admin provisiona/transiciona; owner ativo grava staging; geração diferente e outro UID são negados.
- PASS `npm run test:unit -- tests/unit/simple-reta-final.test.js tests/unit/reta-final-start-timer.test.js tests/unit/reta-final-events.test.js tests/unit/reta-final-core.test.js tests/unit/reta-final-import-view.test.js tests/unit/reta-final-portable.test.js`: 6 arquivos, 101/101.
- **NOT_RUN Emulator/Rules** `npm run test:rules -- tests/emulator/simple-reta-final.test.js`: 1 teste skipped porque `FIRESTORE_EMULATOR_HOST` não está configurado; a avaliação das Rules continua sem execução real.
- `git diff --check` e commit local desta rodada registrados após a validação.
