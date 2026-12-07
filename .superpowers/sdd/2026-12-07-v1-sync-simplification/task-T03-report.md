# T03 — Repositório de documentos e recuperação de rejeições

## Resultado

Implementados `createSimpleRepository` e recuperação local versionada em IndexedDB. Comandos usam o namespace `users/{uid}/v1SimpleNamespaces/{generation}/{kind}/{docId}`, com allowlist de coleções, `setDoc` para create, `updateDoc` para patch, `deleteDoc` para delete e `writeBatch` somente quando `command.writes` é fornecido. Patches vazios não gravam. `subscribe` entrega `docChanges()` e não escreve; `confirmPending` aguarda `waitForPendingWrites`.

Os drafts são duráveis antes da gravação remota, identificados por UID e intentId e nunca são reproduzidos automaticamente. Rejeições e resultados ambíguos mantêm o draft. Um timeout retorna `pending`, conserva o intentId em voo até a promessa SDK terminar e reconcilia o draft se o ACK tardio chegar. Falha ao gravar o draft bloqueia a escrita e retorna `rejected` com `localRecoveryFailed`. Dados enviados e recuperados excluem credenciais e campos operacionais/UI conhecidos.

## TDD e testes

### RED

Com os oito testes obrigatórios escritos e o módulo de repositório ainda ausente, foi executado:

```powershell
npm run test:unit -- tests/unit/simple-repository.test.js
```

Resultado: FAIL esperado por módulo `repository.js` ausente. Após introduzir o esqueleto mínimo exportando a interface, o mesmo comando executou os testes e observou **8/8 falhas comportamentais**, incluindo nenhum write/subscribe e ausência de recuperação. A implementação foi então feita contra esses testes.

### GREEN

```powershell
npm run test:unit -- tests/unit/simple-repository.test.js
```

Resultado final: **PASS, 13 testes** (os oito obrigatórios e cinco casos adicionais: no-op, batch, recuperação durável/UID/limpeza com evidência, sanitização e timeout com deduplicação até conclusão tardia). O controlador informou anteriormente 12/12 no estágio anterior; a versão final local executada pelo agente contém também o teste de timeout e passou 13/13.

### Correção T03 — round 1/5 (no-op em batch)

RED: adicionados `batch_containing_only_empty_patches_is_no_op` e `batch_filters_empty_patch_when_real_change_is_present`. Antes da correção, `npm run test:unit -- tests/unit/simple-repository.test.js` falhou nos dois: tentativa de commit/update para batches vazios e duas chamadas de update no caso misto.

GREEN: `submit` filtra patches vazios antes de salvar recovery; se não restar operação, retorna `{status:'confirmed', noOp:true}` sem draft nem SDK. `perform` também filtra patches vazios defensivamente e não cria/commita batch vazio. O caso misto envia somente o patch efetivo.

Comando após a correção: `npm run test:unit -- tests/unit/simple-repository.test.js` — **PASS, 15 testes**.

```powershell
npm run test:unit -- tests/unit/simple-repository.test.js tests/unit/simple-session.test.js
```

Resultado observado antes da adição final do caso de timeout: **PASS, 21 testes (12 repository + 9 session)**. O teste unitário de repository foi rodado novamente após as últimas mudanças e passou 13/13.

### NOT_RUN

- **Emulator — NOT_RUN.** Comando tentado: `npm run test:rules -- tests/emulator/simple-repository.test.js`. Causa exata: conexão recusada em `127.0.0.1:8085` (`ECONNREFUSED`); o Firestore Emulator não estava iniciado. Nenhum serviço foi iniciado.
- **E2E — NOT_RUN.** Comando tentado: `npx playwright test --project=chromium --reporter=line tests/e2e/simple-recovery.spec.js`. Causa exata: executável Playwright ausente em `...\ms-playwright\chromium_headless_shell-1255\chrome-headless-shell.exe`. Nenhum download foi iniciado.

Checagem sintática dos cinco arquivos JS: **PASS** com `node --check`. `git diff --check`: **PASS** antes de staging.

## Arquivos

- `src/js/sync/simple/repository.js`
- `src/js/sync/simple/recovery.js`
- `tests/unit/simple-repository.test.js`
- `tests/emulator/simple-repository.test.js`
- `tests/e2e/simple-recovery.spec.js`
- O hook local de pre-commit executou `bump-cache` automaticamente (10.21 → 10.22) e incluiu `src/index.html`, `src/sw.js`, `src/js/sync/sync-diagnostic.js` e `tests/unit/css-architecture.test.js` no commit.

## Limites e auto-revisão

- Não acessados Firebase real, Rules remotas, deploy ou checkout principal. Nenhum download/serviço foi iniciado.
- Emulator e navegador permanecem sem validação executável pelas causas acima; os testes foram adicionados para execução quando esses ambientes estiverem disponíveis.
- `confirmed` representa ACK positivo da promessa da escrita SDK; timeout é `pending`; erro sem evidência de rejeição explícita é `unknown`. Erros de validação/permissão/not-found são `rejected`.
- Recuperação protege a intenção da mutação rejeitada e não constitui replicador, fila automática, recibo remoto ou scheduler.
- Estado Git inicial: branch `codex/v1-sync-simplification`, sete commits à frente de `origin/main`; checkout estava limpo. Integração/push não fazem parte desta tarefa.
- Espaço livre inicial observado em C: aproximadamente 456 GB; artefatos volumosos ou temporários não foram produzidos.

## Integração

Commit local anterior `9b904315` contém o T03 inicial e as atualizações automáticas do hook de cache. O round 1/5 está pendente de `git diff --check` e novo commit local. Push, deploy e alteração do checkout principal não realizados.
