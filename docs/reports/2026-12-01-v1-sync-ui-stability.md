# Estudo Organizado V1 — Confiabilidade da Sincronização e Estabilidade da UI

**Data:** 01/12/2026
**Versão local:** 10.10
**Baseline:** `5d9b6637d4b10d782cefc183e5dcea031b0917db`
**Commit funcional:** `ef2ba4a5ae4bb4cd3bdd04e0cb294c03fb48597d`
**Classificação:** `V1_SYNC_UI_STABILITY_PARTIALLY_RESOLVED`

## Resultado

A V1 passou a tratar alterações materiais e metadados de forma distinta, evitou reconstruções da interface para deltas já aplicados, preservou superfícies em edição e impediu que uma revisão remota da Reta Final sobrescrevesse uma alteração local concorrente. O indicador não entra em “Sincronizando” apenas porque um ACK foi concluído.

A validação local ficou verde em 3.243 testes unitários e 19 testes E2E no Chromium. A classificação permanece parcial porque o Firebase Emulator não pôde ser executado neste ambiente (sem Firebase CLI e Java), a ociosidade real de dez minutos não foi observada contra o Firestore e nenhuma escrita foi feita em produção.

## Preflight e preservação

- Checkout: `C:\Projetos\estudo-organizado`.
- `main` e `origin/main` estavam em `5d9b6637`; árvore inicial limpa.
- Worktrees existentes foram inventariados. O checkout da V2 não foi alterado.
- O checkpoint `.ai/CURRENT.md` era de julho, apontava para `3627b1d` e divergia do GOAL. O estado real do Git foi usado e a divergência foi registrada, sem retomar o trabalho antigo.
- O GOAL de 23/11 exigia autorização separada para produção, deploy, push/merge remoto e cutover. Este trabalho permaneceu local.
- Nenhum IndexedDB, localStorage, cache, outbox ou dado acadêmico real foi limpo, migrado ou restaurado.
- Backup Git verificável antes das alterações: `output/v1-sync-ui-backup-20261201/estudo-organizado-baseline-5d9b6637.bundle`, 17.593.190 bytes, SHA-256 `5202F8663AB1875AA8C5CE93416DAC49E37C4C0BFD4A5293BBA2227D1BCF637E`. `git bundle verify` confirmou história completa.
- Espaço inicial no C:: aproximadamente 248 GiB livres (73,92% em uso).

## Causas confirmadas por código e testes

1. **Renderização sem mudança material.** `handleDelta` agendava refresh mesmo quando `reconcileRemoteDelta` retornava `applied: false`. O estado já atual era relido e a view era reconstruída sem necessidade.
2. **Skeleton em toda atualização.** `renderCurrentView` inseria skeleton antes de qualquer renderização de view pesada, inclusive em refreshes de fundo. Chamadas sucessivas empilhavam timers e podiam renderizar dados obsoletos.
3. **Eco remoto ainda gerava trabalho visual.** O listener de operações próprias podia produzir `setState` e renderização integral, embora o registro já estivesse corrente.
4. **Evento local sem trabalho V1 drenava a fila.** Todo `stateSaved` iniciava a outbox, mesmo quando só `localBackupAt` mudava; isso produzia transições visuais sem operação remota.
5. **Spinner residual no ACK.** O bridge forçava `inFlight = true` no evento `synced`, publicando “Sincronizando” até a leitura durável seguinte.
6. **Estado operacional descartado.** O refresh substituía o estado global pelo snapshot portátil, que exclui `_timerStart`, credenciais e metadados locais.
7. **Edição aberta podia ser sobrescrita.** O estado remoto era aplicado em memória sob um formulário aberto; a baseline também era atualizada, permitindo que o conteúdo antigo do formulário virasse uma nova operação.
8. **Revisão da Reta Final sem CAS sobre o snapshot.** A revisão era derivada de uma leitura antiga e gravada sobre um cache que podia ter mudado durante o fetch.
9. **Leitura ampla do ponteiro.** O worker buscava toda a coleção `meta` antes de comparar a revisão local; ecos e reconexões repetiam a leitura.
10. **Retry de listener fixo.** Erros persistentes de listener eram reagendados a cada segundo, sem backoff.
11. **Baseline com fan-out incorreto.** Um novo assinante podia reenviar o baseline aos assinantes anteriores.
12. **Status duplicado.** Eventos visuais idênticos eram republicados e atualizavam o DOM sem mudança.

O incidente real de 216 requisições não foi reproduzido contra produção. As causas acima foram confirmadas por leitura de código e testes RED/GREEN; a contribuição exata de cada uma para a captura original não pode ser quantificada sem tráfego ou credenciais reais.

## Correções entregues

- Delta só agenda refresh quando `applyRemoteRecord` informa que aplicou mudança.
- Documento removido sem alteração retorna `applied: false`.
- Skeleton limitado à primeira carga da view; o mesmo view usa renderização direta nas atualizações seguintes.
- Timer de render antigo é cancelado quando outra view é solicitada.
- Refresh de fundo preserva scroll e não substitui modal aberto, campo editável ou elemento focado dentro da view.
- Formulário aberto mantém o texto digitado; o estado remoto é adiado até o modal fechar.
- Antes do refresh adiado, um save pendente é persistido para não perder a edição.
- Timers, credenciais locais e metadados operacionais são reaplicados ao snapshot atualizado.
- `stateSaved` informa `materialChanges`; no-op e metadados não drenam a outbox nem acionam status.
- O ACK concluído não ativa `inFlight`; estados visuais idênticos não são republicados.
- Ponteiro repetido é comparado com o plano local antes de `fetchPlanRevision`.
- A aplicação da revisão da Reta Final exige que o cache integral continue igual ao snapshot esperado; se mudou, há retry exponencial limitado.
- Erros de listener usam backoff exponencial e o contador não é zerado por deltas baseline.
- Baseline de um novo assinante é entregue somente a ele.
- Versão, Service Worker, precache e diagnóstico foram elevados para 10.10.

## Testes e evidências

| Verificação | Resultado | Evidência |
| --- | --- | --- |
| Suíte unitária `npm test` | PASS | 192 arquivos, 3.243 testes |
| E2E V1 + status + offline | PASS | 17/17 no Chromium |
| E2E precache + importação Reta Final | PASS | 2/2 no Chromium |
| `npm run lint` | PASS com avisos | 0 erros; 3.112 avisos preexistentes no repositório |
| `npm run bump:check` | PASS | `APP_VERSION 10.10` |
| `git diff --check` | PASS | sem erro de whitespace |
| `npm run format:check` | FAIL | 175 arquivos do projeto não são Prettier-conformes; não foi feita reformatação global fora do escopo |
| Firebase Emulator | NOT_RUN | `firebase` e `java` indisponíveis no PATH; não foram instalados recursos externos |
| Produção / dispositivo físico | NOT_RUN | sem autorização de deploy, push ou operação sobre dados reais |

RED/GREEN específicos:

- RED confirmou drenagem após evento metadata-only, refresh para delta não aplicado, spinner após ACK, skeleton na segunda renderização, formulário sobrescrito, backoff fixo, ponteiro lido antes da comparação, CAS de plano ausente e baseline sem rearme.
- GREEN confirmou cada contrato após a correção e após a regressão integral.
- O teste E2E de delta repetido envia 20 vezes a mesma revisão e mede **0 mutações** em `#main-content` e **0** chamadas a `applyRemoteOperation`.
- O teste E2E de formulário aberto confirma que o rascunho permanece, o modal continua aberto, o cache remoto é atualizado e o render é rearmado após fechar o modal.

## Volume sintético

Execução isolada com `prepareLocalCommit` em Node, sem dados reais. O script e o JSON estão em `output/v1-sync-ui-evidence/`.

| Registros | Operações na primeira preparação | Tempo de criação | No-op seguinte | Operações no no-op |
| ---: | ---: | ---: | ---: | ---: |
| 100 | 101 | 70,40 ms | 25,32 ms | 0 |
| 500 | 501 | 72,44 ms | 107,88 ms | 0 |
| 1.000 | 1.001 | 97,63 ms | 192,00 ms | 0 |
| 5.000 | 5.001 | 505,45 ms | 935,47 ms | 0 |

Os tempos são de um processo Node local e não substituem medição em Chromium, dispositivo móvel ou Firestore.

## Matriz de funcionalidades

A matriz completa está em `2026-12-01-v1-sync-ui-stability-matrix.csv`. Em todas as linhas, “regressão” significa cobertura unitária existente ou criada; não significa homologação física.

| Fluxo | Auditoria | Evidência local | Estado |
| --- | --- | --- | --- |
| Página Inicial | Refresh de fundo, skeleton e foco | Componentes + E2E | PASS local |
| Study Organizer | Render leve, modal e edição | Componentes + E2E | PASS local |
| Cronômetro/Pomodoro | `_timerStart` preservado; intervalo não recriado por sync | Worker + lógica | PASS local |
| Calendário | Render e navegação | Suíte unitária | PASS local |
| Ciclo | Render agrupado e plano | Suíte unitária | PASS local |
| Dashboard | Skeleton só na carga e gráficos | Componentes + views | PASS local |
| Pontos Fracos | Render e persistência | Suíte unitária | PASS local |
| Revisões | Render e exclusões | Suíte unitária | PASS local |
| Histórico de Sessões | Render e registros | Suíte unitária | PASS local |
| Hábitos | Exclusão, tombstones e render | Suíte unitária | PASS local |
| Editais | CRUD, importação e dashboard | Suíte unitária | PASS local |
| Edital Verticalizado | Render e navegação | Suíte unitária | PASS local |
| Editais Anteriores | Render e arquivamento | Suíte unitária | PASS local |
| Inteligência de Banca | Parser e render | Suíte unitária | PASS local |
| Configurações | Indicador, save e sync | E2E de status | PASS local |
| Reta Final | Ponteiro, CAS, exclusão/importação, lotes | Unitário + E2E importação | PASS local |
| Backups/restauração | Save atômico e recuperação | Suíte unitária | PASS local |
| Importação/exportação | JSON, preview e rejeição inválida | E2E + unitário | PASS local |
| Inicialização/migrações | Bootstrap e migrações | Suíte unitária | PASS local |
| Autenticação/reconexão | Troca de UID, ACK e retry | E2E + unitário | PASS local |
| Service Worker | Precache, reload offline e versão | 3 E2E offline + precache | PASS local |
| Firestore Emulator | Regras e integração real | Ferramentas ausentes | NOT_RUN |
| Produção | Deploy e dados reais | Sem autorização | NOT_RUN |

## Gates

| Gate | Estado | Justificativa |
| --- | --- | --- |
| G1 — Dados | PARCIAL | Backup Git verificado, testes de perda/atomicidade verdes; dados reais não inspecionados |
| G2 — Sincronização | PARCIAL | No-op e loops cobertos localmente; Firestore real e 10 min contra produção não medidos |
| G3 — Interface | PASS local | Zero skeleton em refresh da mesma view; 0 mutações em 20 deltas repetidos; modal/foco/scroll protegidos |
| G4 — Desempenho | PARCIAL | Volume sintético e reduções estáticas comprovadas; CPU/memória e custo Firebase real não acessíveis |
| G5 — Testes | PARCIAL | Unitário e Playwright verdes; Emulator, concorrência real e device tests pendentes |
| G6 — Integração | PASS local | Commit local na `main`; documentação e rollback preparados; remoto não alterado |
| G7 — Produção | NOT_RUN | Sem autorização e sem verificação do portal real |

## Revisão independente

Dois revisores independentes, em modo somente leitura, examinaram o diff. Foram corrigidos: sobrescrita de formulário, metadata-only com trabalho material, ausência de CAS no plano, leitura prematura do cache, render descartado sem rearme, baseline reenviado, retry de listener sem backoff, no-op visual e retry de plano reiniciado por deltas alheios. Não restou achado P0/P1 após as correções e os testes específicos.

## Git, integração e publicação

- Commit funcional local: `ef2ba4a5ae4bb4cd3bdd04e0cb294c03fb48597d`.
- Branch: `main`; `origin/main` permanece em `5d9b6637`.
- Não houve push, merge remoto, PR, deploy ou alteração de Firebase real.
- A V2 e as worktrees preexistentes não foram alteradas.
- A versão local é 10.10; a versão em produção não foi verificada nem alterada.

## Backup e rollback

Backup anterior:

```powershell
git bundle verify output\v1-sync-ui-backup-20261201\estudo-organizado-baseline-5d9b6637.bundle
```

Rollback do commit funcional, preservando histórico:

```powershell
git revert --no-edit ef2ba4a5ae4bb4cd3bdd04e0cb294c03fb48597d
```

Para inspecionar sem aplicar: `git show ef2ba4a5 --stat` e `git diff 5d9b6637..ef2ba4a5`. O bundle permite recuperar o baseline completo sem depender de conexão.

## Limitações e próximo passo

1. Executar Firebase Emulator/Auth e regras em ambiente com Firebase CLI e Java.
2. Medir reads/writes, CPU, memória e long tasks no Chromium e em dispositivo real.
3. Repetir o cenário “excluir Reta Final antiga/importar nova” com a geração e os dados reais, preservando backup.
4. Observar dez minutos de ociosidade após estabilização contra o Firestore, sem limpar a outbox.
5. Validar o portal publicado somente após autorização explícita de push/deploy.
