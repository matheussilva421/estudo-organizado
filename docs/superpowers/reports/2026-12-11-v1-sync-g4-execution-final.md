# G4 — Execução final da sincronização V1 simplificada

**Data:** 11/12/2026; atualização operacional em 12/12/2026  
**Candidato autorizado:** `fb80914e9afed318bba2d7e14dbcfe1954f93239` — 10.79  
**Produção final:** `1f863ab4` — 10.87 (12/12/2026)  
**Main remota:** código de produção `1f863ab4`; documentação de encerramento em commits posteriores   
**Baseline remota:** `3624b3254456417446cb9247aa75bf615a55baf736569bace49241ec6cd86c0a`  
**Geração:** `v1_f4f9af2923d3b0da9599de32e1c897ae4ef46903`  
**Classificação:** `V1_PRODUCTION_ACCEPTANCE_COMPLETE_WITH_EXTERNAL_LIMITATIONS`

## 0. Encerramento operacional de 12/12/2026 — 10.87

A produção passou a servir 10.87 (`1f863ab4`), com as correções 10.85 (adapters
simple após projeção tardia), 10.86 (importação da Reta Final e fim do replay
manual de rascunhos legados) e 10.87 (writer do plano a partir do estado local,
remoção remota por IDs reais, bloqueio de mutação local sem runtime simple e
rollback em falha de confirmação).

A Reta Final antiga `rfplan_mx8wymixbw8ghxe` foi removida como planejamento
ativo. O novo plano `rfplan_mxl1zuxtb0qg6ph` foi ativado com 106 blocos,
10.600 minutos, 53 dias, de 14/12/2026 a 28/02/2027. A leitura direta do
Firestore confirmou o novo `meta/planejamento` e os 106 blocos
`rf_mxl1zuxs…`; os blocos antigos `rf_mx8wymiz…` não permaneceram na coleção
ativa. Após reload e após o botão manual do Firestore, o plano novo continuou
ativo.

No Calendário de produção, 12/12/2026 ficou sem eventos automáticos (os oito
blocos antigos não estão mais lá), 14/12/2026 mostra dois eventos novos e
7/12/2026 preserva os dois eventos estudados do histórico.

O confronto pré/pós registrou 232 eventos automáticos antigos removidos (todos
sem tempo acumulado, sessão ou status `estudei`), 106 eventos automáticos novos,
329 eventos ativos, 4 editais, 49 disciplinas, 1.825 assuntos e 5 tombstones.
As sessões realizadas e os eventos independentes foram preservados. A
equivalência semântica entre o arquivo v1 fornecido e o export v2 normalizado
foi 106/106 blocos, 0 divergências.

Backups privados: pré-operação `11E47383…` (1.846.300 bytes), pós-operação
`88EC4D40…` (1.567.071 bytes) e export portátil da nova Reta Final
`DC0F5F1E…`; arquivo novo `A381F690…` (73.370 bytes). Os backups não são
incluídos no ZIP de revisão.

Firestore manual: PASS. Cloudflare manual: NOT_RUN, pois URL/token não estão
configurados no perfil; o Worker e as rotas permanecem preservados. O teste
dedicado de PWA/offline em Chromium isolado passou 2/2 na 10.87; dispositivos
físicos permanecem NOT_RUN. Suíte unitária final: 216 arquivos, 3.524 testes
PASS.

A observação de ociosidade em produção durou 10m05s (23:41:45–23:51:50 UTC).
O tamanho do texto do DOM (13.489) e a contagem de nós (1.905) ficaram
idênticos, o indicador permaneceu “Tudo sincronizado”, o plano novo continuou
em 0/106 blocos/176,7h e não houve erro de console, rebuild visível, skeleton
recorrente ou escrita acadêmica observável.

## 1. Resultado

O corte foi executado na ordem autorizada. As Rules candidatas foram publicadas, o controle passou por `legacy → maintenance → simple`, 863 documentos foram migrados para `v1SimpleNamespaces/{generation}` e a leitura integral de retorno teve zero divergências. O runtime simple iniciou em produção, confirmou o estado `simple` no servidor e o botão manual do Firestore respondeu “Dados atualizados na nuvem”.

O candidato 10.79 não iniciava o runtime simple em produção porque a sessão ainda exigia um runtime sintético. A homologação detectou o bloqueio, a regra foi corrigida para aceitar autoridade `simple` confirmada pelo servidor (10.80), e a UI passou a mostrar o status simple e os campos de configuração do Cloudflare (10.82).

O teste de escrita real em 10.82 encontrou um segundo bloqueio: o modo simple ainda executava o commit local do V1 e rejeitava um tombstone legado nulo em `config.entityTombstones`, impedindo qualquer gravação local. A correção 10.83 mantém o antigo outbox V1 ocioso quando a autoridade `simple` está ativa; o caminho de persistência local passa a usar o envelope não-V1. A suíte unitária final passou 3.510/3.510 e as Rules 56/56.

A regressão offline encontrou um terceiro defeito: `status-snapshot.js`, importado pelo `app.js` desde a 10.82, não estava no precache do Service Worker. Offline o módulo não carregava e o app não inicializava. A 10.84 inclui o módulo no precache; os 12 cenários offline/legado passaram e a suíte E2E completa fechou 243 PASS, 3 skips, 0 falhas.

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
| Commit de produção | `1123c809` |
| Versão | 10.84 |
| `sw.js` público | `APP_VERSION = '10.84'`, HTTP 200 |
| Assets | `main.js` e `sw-register.js` com `?v=10.84` |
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
| Botão manual Firestore | PASS em 10.82 — clique confirmou “Dados atualizados na nuvem” |
| Criação de evento | FAIL em 10.82 por tombstone nulo; corrigida em 10.83 |
| Reteste de escrita em 10.84 | NOT_RUN — a reabertura da produção foi bloqueada pela salvaguarda do navegador após a falha local de 10.82 |
| Botão manual Cloudflare | NOT_RUN — URL/token não estavam configurados neste perfil; campos de configuração foram restaurados em 10.82 |
| Reload/PWA | PASS — Service Worker 10.84, shell offline e reload validados no teste dedicado |
| Dispositivos físicos | NOT_RUN — nenhum aparelho foi conectado; emulação Android/tablet permanece como evidência sintética anterior |
| Ociosidade real de 10 min | NOT_RUN na produção; a evidência de 10 min com zero writes foi obtida no runtime candidato antes do corte |

## 6. Testes

| Suíte | Resultado |
|---|---|
| Unit/integration final (`npx vitest run`) | 215 arquivos, 3.510 testes PASS |
| E2E completo final | 243 PASS, 3 skips, 0 falhas |
| Offline/legado | 12/12 PASS |
| Regressão tombstone nulo | 1/1 PASS; V1 falha e simple salva |
| PWA dedicado (`SIMPLE_PWA_E2E=1`) | 2/2 PASS; shell, reload e offline |
| Rules/Emulator final | 56/56 PASS |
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

`V1_PRODUCTION_ACCEPTANCE_COMPLETE_WITH_EXTERNAL_LIMITATIONS`.

A migração, a publicação, o runtime simple, o PWA, os cenários offline/legado,
a escrita real de 12/12, o Firestore manual, a substituição da Reta Final e a
ociosidade de 10 minutos estão verificados. A homologação Cloudflare com
credencial real e os dispositivos físicos permanecem externos e NOT_RUN por
ausência de token configurado e de aparelho conectado. O freeze permanece
ativo; nenhuma nova rodada de otimização deve ser iniciada.

O desenvolvimento ativo deve permanecer congelado; reabrir apenas por P0/P1, falha concreta de uso, risco de segurança ou consumo comprovadamente excessivo. Não iniciar nova rodada de otimizações.

## 10. Freeze

`DEVELOPMENT_FREEZE = ACTIVE`  
`FEATURE_FREEZE = ACTIVE`  
`AUTOMATIC_SYNC_ENGINE = FIRESTORE_SIMPLE`  
`LEGACY_AUTOMATIC_WRITER = DISABLED` no fluxo normal  
`FIRESTORE_SPARK_ONLY = TRUE`  
`CLOUDFLARE_FREE_ONLY = TRUE`  
`V2_PRESERVED = TRUE`

A matriz A01–A20/G0–G7/T00–T18 e o registro sanitizado da autorização G4 acompanham o pacote final.
