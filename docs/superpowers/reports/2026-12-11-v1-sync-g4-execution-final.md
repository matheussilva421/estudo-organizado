# G4 — Execução final da sincronização V1 simplificada

**Data:** 11/12/2026  
**Candidato autorizado:** `fb80914e9afed318bba2d7e14dbcfe1954f93239` — 10.79  
**Produção final:** `5384168a` — 10.82  
**Main remota:** código `5384168a`; documentação final no mesmo `main`  
**Baseline remota:** `3624b3254456417446cb9247aa75bf615a55baf736569bace49241ec6cd86c0a`  
**Geração:** `v1_f4f9af2923d3b0da9599de32e1c897ae4ef46903`  
**Classificação:** `V1_SIMPLIFIED_SYNC_TECHNICALLY_VERIFIED_EXTERNAL_VALIDATION_PENDING`

## 1. Resultado

O corte foi executado na ordem autorizada. As Rules candidatas foram publicadas, o controle passou por `legacy → maintenance → simple`, 863 documentos foram migrados para `v1SimpleNamespaces/{generation}` e a leitura integral de retorno teve zero divergências. O runtime simple iniciou em produção, confirmou o estado `simple` no servidor e o botão manual do Firestore respondeu “Dados atualizados na nuvem”.

O candidato 10.79 não iniciava o runtime simple em produção porque a sessão ainda exigia um runtime sintético. A homologação detectou o bloqueio, a regra foi corrigida para aceitar autoridade `simple` confirmada pelo servidor (10.80), e a UI passou a mostrar o status simple e os campos de configuração do Cloudflare (10.82). Todas as correções foram testadas e publicadas em `main`.

## 2. Fronteiras executadas

| Etapa | Evidência | Estado |
|---|---|---|
| Rules | `firebase deploy --only firestore:rules` concluído; Rules anteriores guardadas em `.goal-work/private-backups/20261211-pre-cutover/firestore-rules-before.js` | PASS |
| Controle | `v1SimpleControl/current` com `schemaVersion: 1`, geração autorizada e estado final `simple` | PASS |
| Fence | Estado `maintenance` bloqueou escritas legadas antes da migração; o cliente antigo ficou impedido de escrever | PASS |
| Migração | 863 documentos em 5 lotes; 0 divergências na leitura de retorno | PASS |
| Ativação | Namespace simple aceita escrita somente com controle `simple` e geração correspondente | PASS |
| Aplicação | `main` publicada; produção serve 10.82 | PASS |
| Worker | `estudo-sync-api` publicado com snapshots imutáveis e rotas legadas preservadas | PASS |

## 3. Migração

O bundle `conversion/simple-docs.json` totalizou 863 documentos:

| Coleção | Documentos |
|---|---:|
| editais | 4 |
| disciplinas | 49 |
| eventos | 454 |
| habitos | 225 |
| retaFinalBlocos | 120 |
| meta | 6 |
| tombstones | 5 |

O manifesto do dry-run permaneceu completo (`complete: true`, `cutoverBlocked: false`), com equivalência semântica zero e `businessDigest` `411a5742b6986172c5e4cfba84c1e6468c2b2cb0f162ca6c3c2afe722acc1a16`. O hash do manifesto é `15fd7318feb6054e4b95b947eda04232d6660ca28ae34f2b4f56046c3b629273`.

A migração usou escrita somente-criação, em lotes de 200 writes. O relatório local registra `written: 863`, `mismatchCount: 0` e `bundleSha256: 3a87063f2389054bd14d1f0bb82ecb4aac737b481543d72a9b3f35c93437b234`.

## 4. Publicação

| Item | Valor |
|---|---|
| Commit de produção | `5384168a4c225fb289e7584bb9b863dc19ae1f54` |
| Versão | 10.82 |
| `sw.js` público | `APP_VERSION = '10.82'`, HTTP 200 |
| Assets | `main.js` e `sw-register.js` com `?v=10.82` |
| Worker de backup | `estudo-sync-api`, deployment `845fcc1a8bfe4eda92bb23743a0001b0` |
| Rotas imutáveis | `POST /backup`, `GET /backup/{id}`, `GET /backups` |
| Rotas legadas | `GET /` e `POST /` mantidas sobre `estudo_estado_v1`/`estudo_meta_v1` |
| Segredo | `AUTH_TOKEN` preservado; nenhum token foi incluído nas evidências |
| KV | `ESTUDO_KV` (`c56d3da5e1a4494a943db53cad8260f9`) preservado |

O Worker candidato foi publicado com `keep_bindings: ['secret_text']`; a consulta de settings confirmou os bindings `AUTH_TOKEN` e `ESTUDO_KV`. Requisições sem token retornam 401 em `/`, `/backups` e `/backup/{id}`; `OPTIONS` retorna 204.

## 5. Homologação em produção

| Verificação | Resultado |
|---|---|
| Sessão Google existente | PASS — app abriu autenticado, sem novo login |
| Boot e autoridade | PASS — runtime simple iniciou sem erro; status “Tudo sincronizado” |
| Dados | PASS — 4 editais, 49 disciplinas, 454 eventos ativos, 225 hábitos e 120 blocos disponíveis |
| Página inicial e Calendário | PASS — dashboard e grade mensal renderizaram os eventos migrados |
| Central de Sincronização | PASS — botão Firestore e campos de Cloudflare visíveis; aviso legado de 253 conflitos não é apresentado como pendência simple |
| Botão manual Firestore | PASS — clique confirmou “Dados atualizados na nuvem” |
| Botão manual Cloudflare | NOT_RUN — URL/token não estavam configurados neste perfil; campos de configuração foram restaurados em 10.82 |
| Reload/PWA | PASS — atualização de Service Worker aplicada; versão 10.82 confirmada |
| Dispositivos físicos | NOT_RUN — nenhum aparelho foi conectado; emulação Android/tablet permanece como evidência sintética anterior |
| Ociosidade real de 10 min | NOT_RUN na produção; a evidência de 10 min com zero writes foi obtida no runtime candidato antes do corte |

## 6. Testes

| Suíte | Resultado |
|---|---|
| Unit/integration final (`npx vitest run`) | 214 arquivos, 3.508 testes PASS |
| E2E focado 10.82 | 4 PASS, 5 skips, 0 falhas |
| E2E de referência pré-G4 | 242 PASS, 3 skips, 0 falhas |
| Rules/Emulator pré-G4 | 56/56 PASS |
| Worker combinado | teste focado 2/2 PASS; endpoints reais 401/204 |

## 7. Dados legados e riscos residuais

- A fila legada preservada no IndexedDB registra **6 operações pendentes** e **253 conflitos** (130 eventos, 120 blocos de Reta Final, 2 exclusões de eventos e 1 meta). Esses registros não foram apagados nem reaplicados automaticamente; o diagnóstico continua disponível para recuperação manual.
- As 6 operações pendentes não são reaplicadas automaticamente. Alterações locais que ainda dependam delas podem não aparecer no estado ativo até a recuperação manual; os dados continuam preservados no IndexedDB e nos artefatos privados.
- 389 eventos e 388 blocos marcados como deletados na origem não entram no estado ativo; envelopes e tombstones permanecem.
- 114 colisões de slot de eventos foram remapeadas deterministicamente. Todos os 454 eventos foram preservados; a UI pode exibir eventos distintos que antes compartilhavam o mesmo slot.
- O snapshot `snapshots/main` é de 23/11/2026 e não é a fonte atual.
- 57 referências legado evento→aula permanecem inválidas e não foram saneadas nesta rodada.
- Nenhum dado antigo foi excluído do Firestore; o legado permanece somente para leitura/recuperação.

## 8. Rollback e recuperação

Antes da primeira escrita simple, o rollback compatível consistia em voltar o controle para `legacy` e republicar o código anterior. Depois da primeira escrita, a recuperação é forward-only: preservar o namespace simple, corrigir a causa e republicar; nunca restaurar um snapshot antigo sobre dados novos. O backup do código candidato está em `.goal-work/private-backups/20261211-pre-cutover/candidate.bundle` (SHA-256 `C4437EBCA178D36BABD38C8022F5B3832EF7FCEF07A0EDF288B6FF1181FB755B`).

## 9. Classificação e próximo passo

`V1_SIMPLIFIED_SYNC_TECHNICALLY_VERIFIED_EXTERNAL_VALIDATION_PENDING`.

A simplificação está publicada e tecnicamente verificada em produção. A classificação de release com freeze integral exige a validação externa que não foi executada: dispositivo físico, homologação Cloudflare com credencial real e observação de ociosidade diretamente na produção. Não há P0/P1 conhecido na release 10.82.

O desenvolvimento ativo deve permanecer congelado; reabrir apenas por P0/P1, falha concreta de uso, risco de segurança ou consumo comprovadamente excessivo. Não iniciar nova rodada de otimizações.
