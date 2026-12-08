# T09 — Relatório de implementação

## Estado

- Implementado no worktree `codex/v1-sync-simplification`, checkpoint inicial `b12a3185`.
- `src/js/sync/simple/backup.js` cria envelopes assinados por hash semântico `canonical-json-v1+sha256`, valida envelopes e JSON legado, e prepara prévia somente de leitura.
- A captura usa `getCompleteness`/`captureConsistentState`; completude desconhecida bloqueia backup normal. `allowPartial` produz rótulo explícito `BACKUP PARCIAL`.
- O payload continua sendo JSON de estado legado schema 12 criado por `createExportableState`, preservando IDs. A sanitização remove credenciais, caches e campos operacionais. Pendências ficam identificadas como não confirmadas e o envelope de recuperação só é incluído quando fornecido e necessário.
- O Drive deixou de iniciar envio ao concluir OAuth; o envio continua disponível pela ação manual.
- Testes E2E têm scaffold intencionalmente ignorado: **NOT_RUN** (sem adapter/UI E2E neste escopo focado).

## Verificação

- `tests/unit/simple-backup.test.js`: **PASS 8/8** (ciclo focado confirmado antes do fechamento).
- Regressão focada `simple-backup`, `backup-restore`, `simple-projection`, `drive-sync`: **PASS 43/43** no estado antes da verificação experimental adicional.
- A verificação experimental de igualdade estrita entre state e projeção falhou em fixture com campos secretos sanitizados; removi esse experimento e mantive os oito testes pedidos. Não executei nova suíte após essa reversão.
- E2E `tests/e2e/simple-backup.spec.js`: **NOT_RUN**, scaffold marcado `test.skip`.
- `git diff --check`: **PASS** antes do commit.
- Suíte completa e E2E: **NOT_RUN** a pedido.

## Limites e riscos

- O envelope guarda o formato legado restaurável e uma prova/hash da projeção consistente; não converte a projeção normalizada em substituto da árvore V12.
- A criação do envelope exige `recovery` com estado JSON legado válido. Chamadores de produção ainda precisam fornecer a captura/projeção e esse estado na mesma fronteira consistente.
- Não houve integração da interface de exportação/restauração nem teste de navegador.
- Nenhuma conta externa, backend, credencial ou escritor automático do Drive foi usado.

## Higiene e Git

- Espaço livre em C: início ~435,3 GB; fechamento ~433,5 GB (redução observada ~1,7 GB durante as verificações, abaixo do limiar de investigação de 5 GB). Sem artefato volumoso ou temporário criado intencionalmente; nada removido.
- Dados existentes preservados; checkout principal não alterado.
- Commit local `feat(backup): verify complete export and isolated recovery`, worktree limpo após commit; sem push/deploy.
- O hook local executou bump automático `10.37 → 10.38`, incluindo `src/index.html`, `src/sw.js`, `src/js/sync/sync-diagnostic.js` e `tests/unit/css-architecture.test.js` no commit.
- Próximo passo: integrar o adapter/UI em uma tarefa autorizada e executar E2E isolado.
