# T09 — Relatório de implementação

## Estado

- Implementado no worktree `codex/v1-sync-simplification`, checkpoint inicial `b12a3185`.
- `src/js/sync/simple/backup.js` cria envelopes assinados por hash semântico `canonical-json-v1+sha256`, valida envelopes e JSON legado, e prepara prévia somente de leitura.
- A captura usa `getCompleteness`/`captureConsistentState`; backup completo compara canonicamente a projeção capturada com `normalizeStateRecords` do JSON exportado. Divergência bloqueia o completo ou rebaixa para parcial quando autorizado.
- O payload continua sendo JSON de estado legado schema 12 criado por `createExportableState`, preservando IDs. A sanitização remove credenciais, caches e campos operacionais. Pendências ficam identificadas como não confirmadas e o envelope de recuperação só é incluído quando fornecido e necessário.
- Escopo exige strings não vazias `uid` e `generation` que coincidam com a projeção. Pendências são buscadas recursivamente em `recovery`, `recoveryEnvelope` e `envelope`, incluindo `drafts`, `pendingOperations` e `pendingUnconfirmed`.
- Adapter de backup simples é opt-in. Sem registro, exportação/importação seguem JSON legado. Com registro, exportação usa envelope verificado; importação valida e abre prévia antes da mutação, bloqueando restore parcial. Nenhum adapter foi ativado automaticamente em produção.
- Restore verificado mantém o botão de mutação desabilitado enquanto houver qualquer `blockingReason` (pendência não confirmada, registro alterado ou backup parcial) e revalida a prévia no clique.
- O adapter exige `createPreRestoreBackup`. Antes de restaurar, aguarda essa operação e valida uma cópia local como envelope íntegro e completo; ausência, `null` ou cópia inválida aborta sem chamar `restore`.
- O Drive deixou de iniciar envio ao concluir OAuth; o envio continua disponível pela ação manual.
- Testes E2E têm scaffold intencionalmente ignorado: **NOT_RUN**.

## Verificação

- Controlador confirmou **11/11** em `simple-backup` e **36/36** em `config-view` para esta rodada de correção.
- Execução local focada dos seis arquivos `simple-backup`, `backup-restore`, `simple-projection`, `config-view`, `config-actions` e `drive-sync`: **PASS 116/116**.
- Round 2 focado em `simple-backup` e `config-view`: **PASS 53/53** (14 + 39).
- Round 3: `npm test -- --run tests/unit/simple-backup.test.js tests/unit/config-view.test.js`: **PASS 57/57** (16 + 41). Inclui scope obrigatório/mismatch, persistência confirmada, fingerprint estável e bloqueio de restore quando o estado ou conflitos mudam após a prévia.
- Round 4: `npm test -- --run tests/unit/simple-backup.test.js tests/unit/config-view.test.js`: **PASS 59/59** (17 + 42). O contrato agora passa `expectedFingerprint` a `restore`; o teste simula divergência dentro da fronteira atômica do adapter e confirma que não há mutação.
- `git diff --check`: **PASS** nesta rodada.
- E2E `tests/e2e/simple-backup.spec.js`: **NOT_RUN**, scaffold marcado `test.skip`.
- Suíte completa e E2E: **NOT_RUN**.

## Limites e riscos

- O envelope guarda o formato legado restaurável e uma prova/hash da projeção consistente; não converte a projeção normalizada em substituto da árvore V12.
- A criação do envelope exige `recovery` com estado JSON legado válido. O adapter deve fornecer captura/projeção e estado na mesma fronteira consistente.
- UI coberta por unit tests; navegador/E2E não verificado.
- Nenhuma conta externa, backend, credencial ou escritor automático do Drive foi usado.

## Higiene e Git

- Espaço livre em C: abertura desta rodada ~433,5 GB; medição antes do commit ~433,0 GB (redução ~0,5 GB, abaixo do limiar de investigação de 5 GB). Sem artefato volumoso ou temporário criado intencionalmente; nada removido.
- Dados existentes preservados; checkout principal não alterado.
- Commit local da rodada 1: `f6cc18b7` (`fix(backup): bind snapshots and wire opt-in adapter`). Rodada 2: `92c4fefb` (`fix(backup): gate restore on conflicts and local recovery`); sem push/deploy.
- Round 3 exige `persistPreRestoreBackup` e `getStateFingerprint` no adapter; o restore só prossegue após persistência confirmada e nova validação de scope, fingerprint e conflitos. Commit de implementação: `02c70fb2` (`fix(backup): bind restore to current scope and state`); sem push/deploy.
- Round 4 exige que `restore(envelope, { expectedFingerprint })` compare o fingerprint atomicamente antes de mutar; a UI passa o valor revalidado imediatamente antes da chamada. Commit de implementação: `30afab13` (`fix(backup): guard restore with atomic fingerprint`); sem push/deploy.
- Hook local fez bump automático `10.41 → 10.42` no commit da rodada 4, incluindo `src/index.html`, `src/sw.js`, `src/js/sync/sync-diagnostic.js` e `tests/unit/css-architecture.test.js`.
- Hook local fez bump automático `10.40 → 10.41` no commit da rodada 3, incluindo `src/index.html`, `src/sw.js`, `src/js/sync/sync-diagnostic.js` e `tests/unit/css-architecture.test.js`.
- Hook local fez bump automático `10.39 → 10.40`, incluindo `src/index.html`, `src/sw.js`, `src/js/sync/sync-diagnostic.js` e `tests/unit/css-architecture.test.js` no commit da rodada 2.
- O hook local fez bump automático `10.38 → 10.39`, incluindo `src/index.html`, `src/sw.js`, `src/js/sync/sync-diagnostic.js` e `tests/unit/css-architecture.test.js` no commit.
- Próximo passo: instalar o adapter apenas a partir de contexto simples elegível e executar E2E isolado quando Chromium estiver disponível.
