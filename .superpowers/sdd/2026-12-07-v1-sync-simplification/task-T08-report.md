# Relatório T08 — Sincronização manual Firestore

**Resultado:** implementação local concluída no worktree `v1-sync-simplification`.

## Entrega

- Criado `src/js/sync/simple/manual-firestore.js` com deduplicação por UID/geração, validação de sessão/epoch, uma chamada a `repository.confirmPending()` e verificação posterior de completude, pendências e início de novas escritas.
- Timeout e `AbortSignal` limitam a espera da interface e retornam `pending`; não cancelam a barreira SDK. Offline também permanece `pending`. Rejeição de permissão e `resource-exhausted` retornam `attention` sem retry automático.
- Nenhum write, listener, alternância de rede ou resend é iniciado pelo botão.
- O repositório expõe seu escopo e um contador de início de intents para detectar escrita iniciada durante a barreira. A sessão informa seu modo.
- O adapter em `src/js/sync/manual-sync.js` só é instalado explicitamente com sessão simples; o handler Firestore e o Sync Center só encaminham/exibem o botão simples quando esse adapter está pronto. Sem instalação, o caminho legacy permanece.
- Criado o scaffold E2E `tests/e2e/simple-quota-manual.spec.js`, marcado `test.skip` para o cenário T14 com 100 intents sintéticas, rejeição simulada e reload.

## Verificação

- **RED:** antes de criar o módulo, o comando focal falhou porque `manual-firestore.js` não existia; falha esperada do teste-first.
- **PASS:** `npm run test:unit -- tests/unit/simple-manual-firestore.test.js tests/unit/simple-session.test.js tests/unit/simple-repository.test.js tests/unit/simple-status.test.js tests/unit/sync-manual.test.js tests/unit/config-actions.test.js tests/unit/config-view.test.js` — 7 arquivos, 128 testes aprovados.
- **PASS:** `git diff --cached --check` antes do commit, sem erros.
- **NOT_RUN:** E2E não executado; o arquivo permanece scaffold `skip` até o harness T14 e o ambiente sintético Auth/Firestore estarem prontos. Nenhum teste de quota em produção foi feito.

## Git e limites

- Commit funcional: `26be6288` — `feat(sync): manual Firestore confirmation without duplicate replication`.
- Branch `codex/v1-sync-simplification`, 22 commits à frente de `origin/main`; worktree limpo após o commit funcional.
- O hook pre-commit atualizou automaticamente a versão de cache `10.34` para `10.35` em `src/index.html`, `src/sw.js`, `src/js/sync/sync-diagnostic.js` e `tests/unit/css-architecture.test.js`.
- Não houve push, deploy, acesso a backend real, teste de quota real ou alteração de Rules.

## Pendência

Executar o E2E completo com Auth/Firestore Emulator no T14, incluindo reload, 100 intents sintéticas e recuperação após `resource-exhausted`.

## Correções da revisão T08

- **RED:** novo teste em `tests/unit/simple-repository.test.js` reproduziu a corrida: `confirmPending()` chamava `waitForPendingWrites` antes de um `submit()` ativo liberar `saveRecoveryDraft`. A primeira execução terminou no assert RED; outros testes daquele processo foram contaminados pela recuperação deferred que permaneceu bloqueada após a falha. O teste agora sempre libera o deferred em `finally`.
- **GREEN:** `confirmPending()` captura as `entry.promise` das submissões ativas no escopo antes de esperar; aguarda o snapshot com `Promise.allSettled` e então chama a barreira SDK. A espera local é limitada e configurável por `pendingSubmissionsTimeoutMs` (padrão 15 s); teste comprova que timeout não chama a barreira SDK. Entradas retidas por timeout resolvem sua promise como `pending`, sem deadlock. Submissões posteriores à captura continuam cobertas por `writeRevision` no fluxo manual.
- A chave de deduplicação do sync manual agora inclui UID, geração e epoch. Teste adicional comprova que novo epoch inicia tentativa independente.
- **PASS:** `npm run test:unit -- tests/unit/simple-manual-firestore.test.js tests/unit/simple-repository.test.js tests/unit/simple-status.test.js` — 3 arquivos, 36 testes aprovados.
- **PASS:** `git diff --check` — sem erros.
- Nenhum acesso a backend real, push ou deploy. E2E segue não executado, conforme gate T14.

### Round 2/5 — resultados do drain e estado visual

- **RED:** os testes reproduziram timeout do drain como `attention`, e resultados ativos `rejected`, `pending` e `unknown` como `confirmed`; no repositório, o timeout ainda rejeitava e resultados `rejected`/`pending`/`unknown` eram descartados antes da barreira SDK. O teste com write pendente agora libera o deferred em `finally`, evitando contaminar testes seguintes em falhas RED.
- **GREEN:** `confirmPending()` retorna `{ status: 'pending', code: 'SIMPLE_CONFIRM_TIMEOUT' }` ao atingir o limite sem cancelar writes. Inspeciona todos os resultados do snapshot: rejeição retorna `rejected`; `pending`, `unknown` ou falha incerta retorna `pending`; só estado `confirmed` de todos chega uma vez ao SDK. São aceitos os discriminadores `status` e `state`.
- O manual exibe timeout/pendência/unknown como `pending`, rejeição como `attention`, e só declara `confirmed` após resultado confirmado e barreira SDK.
- **PASS:** `npm run test:unit -- tests/unit/simple-repository.test.js tests/unit/simple-manual-firestore.test.js` — última execução: 2 arquivos, 36 testes aprovados (14 manuais + 22 do repositório). A execução imediatamente anterior, antes do teste de prioridade da rejeição, passou 35/35.
- Sem cancelamento de writes, replay, push, deploy ou backend real.
