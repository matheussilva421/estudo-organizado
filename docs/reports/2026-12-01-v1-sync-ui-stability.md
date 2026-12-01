# Estudo Organizado V1 — Confiabilidade da Sincronização e Estabilidade da UI

**Data:** 01/12/2026
**Versão local:** 10.11
**Baseline:** `5d9b6637d4b10d782cefc183e5dcea031b0917db`
**Commits funcionais:** `ef2ba4a5`, `995483c2` e `b5e9010f`
**Classificação:** `V1_SYNC_UI_STABILITY_LOCAL_VERIFIED`

## Resultado

A V1 passou a tratar alterações materiais e metadados de forma distinta, evitou reconstruções da interface para deltas já aplicados, preservou superfícies em edição e impediu que uma revisão remota da Reta Final sobrescrevesse uma alteração local concorrente. O indicador não entra em “Sincronizando” apenas porque um ACK foi concluído.

A validação local ficou verde em 3.247 testes unitários, 44 testes no Firebase Emulator e nos 206 cenários E2E. A execução foi dividida por ambiente: 193 cenários comuns passaram, 1 cenário nativo ficou skipped sem Auth Emulator e passou ao ser repetido com o Emulator, e 12 cenários multi-dispositivo/offline passaram no Emulator. A observação de ociosidade e as métricas de navegador complementam os gates locais; nenhuma escrita foi feita em produção.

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
13. **Delta pending entre abas não atualizava a aba vizinha.** O IndexedDB compartilhado já continha o valor gravado pela outra aba, mas o worker descartava o delta como `pending` e não relia o cache depois do ACK.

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
- Deltas `pending` ou correntes são reconciliados com o IndexedDB compartilhado; uma comparação estável evita redraw quando cache e memória são iguais.
- Versão, Service Worker, precache e diagnóstico foram elevados para 10.11.

## Testes e evidências

| Verificação | Resultado | Evidência |
| --- | --- | --- |
| Suíte unitária `npm test` | PASS | 192 arquivos, 3.247 testes |
| Firebase Emulator | PASS | 8 arquivos, 44 testes Auth/Firestore |
| E2E de ociosidade real | PASS | 10 min, 0 mutações, 0 skeletons, 0 requisições, 0 long tasks |
| E2E de volume no Chromium | PASS | 100, 500, 1.000 e 5.000 eventos |
| E2E comuns sem Emulator | PASS | 194 executados: 193 passed, 1 skipped; 12 dependentes excluídos |
| E2E dependentes do Emulator | PASS | 12/12; 11 em lote + 1 isolado por `RESOURCE_EXHAUSTED` do emulador |
| Native SDK repetido com Emulator | PASS | 1/1; o cenário skipped da passagem comum passou com Auth Emulator |
| Cobertura E2E cumulativa | PASS | 206/206 cenários aprovados em execução dividida por ambiente |
| Importações de edital | PASS | 9/9 sem a variável do Emulator |
| `npm run lint` | PASS com avisos | 0 erros; 3.112 avisos preexistentes no repositório |
| `npm run bump:check` | PASS | `APP_VERSION 10.11` |
| `git diff --check` | PASS | sem erro de whitespace |
| `npm run format:check` | FAIL | 175 arquivos do projeto não são Prettier-conformes; não foi feita reformatação global fora do escopo |
| Produção / dispositivo físico | NOT_RUN | sem autorização de deploy, push ou operação sobre dados reais |

RED/GREEN específicos:

- RED confirmou drenagem após evento metadata-only, refresh para delta não aplicado, spinner após ACK, skeleton na segunda renderização, formulário sobrescrito, backoff fixo, ponteiro lido antes da comparação, CAS de plano ausente e baseline sem rearme.
- GREEN confirmou cada contrato após a correção e após a regressão integral.
- O teste E2E de delta repetido envia 20 vezes a mesma revisão e mede **0 mutações** em `#main-content` e **0** chamadas a `applyRemoteOperation`.
- O teste E2E de formulário aberto confirma que o rascunho permanece, o modal continua aberto, o cache remoto é atualizado e o render é rearmado após fechar o modal.
- A divergência entre duas abas foi reproduzida: o cache compartilhado já tinha o valor da aba B, mas o worker descartava o delta como `pending`. O refresh passou a rodar após esse delta e a comparação estável evita redraw quando cache e memória são iguais.

## Firebase Emulator

- Firebase CLI 15.8.0 local, projeto `demo-estudo-v1-sync`.
- Temurin OpenJDK 21.0.13.1+2 portátil; JRE e ZIP temporários removidos após a execução.
- Comando: `firebase emulators:exec --only auth,firestore --project demo-estudo-v1-sync "npm run test:rules"`.
- 8 arquivos e **44 testes PASS**, cobrindo regras Firestore, Auth Emulator, segurança/generation, conflitos, Reta Final, migração e transações remotas.
- Benchmark Emulator: bootstrap de 242 documentos em 224,0 ms; edição incremental em 46,1 ms com 5 leituras e 2 escritas contra snapshot legado de 132,6 ms e 44.425 bytes.
- Ao executar multidispositivo e offline num único processo, o emulador retornou `RESOURCE_EXHAUSTED` ao acumular listeners; 11 cenários passaram no lote e o 12º passou isoladamente em um processo limpo.

## Navegador, ociosidade e volume

A janela real de 10 minutos usou dados sintéticos, 20 deltas já correntes antes da espera e monitoramento por `MutationObserver`, `PerformanceObserver` e escuta de requisições.

A janela real precedeu apenas o bump final de versão; o caminho de ociosidade não mudou. A versão 10.11 foi validada pela rajada final de 20 deltas no Chromium e pela janela equivalente de 600.000 ms em timers simulados.

| Métrica | Resultado |
| --- | ---: |
| Mutações em `#main-content` | 0 |
| Skeletons observados | 0 |
| Requisições durante a ociosidade | 0 |
| Long tasks | 0 |
| Chamadas a `applyRemoteOperation` | 0 |
| Memória JS | 7,85 MB → 7,00 MB |

Na rajada curta com métricas CDP: `TaskDuration` 0,0343 s, `ScriptDuration` 0,0110 s, 1 layout e 9 recálculos de estilo; sem long tasks. O conteúdo principal permaneceu visualmente equivalente; as capturas antes/depois acompanham o ZIP.

| Eventos sintéticos | Render da Home | Navegação para Study Organizer |
| ---: | ---: | ---: |
| 100 | 0,6 ms | 6,4 ms |
| 500 | 0,5 ms | 35,2 ms |
| 1.000 | 0,5 ms | 59,3 ms |
| 5.000 | 0,7 ms | 415,6 ms |

O tempo de render da Home usa o agregador memoizado do app; a navegação mede a construção da view. Os números são locais e não representam latência Firestore ou dispositivo móvel.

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
| Firestore Emulator | Regras, Auth e integração | 8 arquivos / 44 testes | PASS local |
| Produção | Deploy e dados reais | Sem autorização | NOT_RUN |

## Gates

| Gate | Estado | Justificativa |
| --- | --- | --- |
| G1 — Dados | PASS local | Backup Git verificado, testes de perda/atomicidade verdes; dados reais não foram acessados nem alterados |
| G2 — Sincronização | PASS local | 10 min reais com 0 rede, 0 mutação, 0 outbox e 0 loop; Firestore de produção não medido |
| G3 — Interface | PASS local | Zero skeleton em refresh da mesma view; 0 mutações em 20 deltas repetidos; modal/foco/scroll protegidos |
| G4 — Desempenho | PASS local | Volume, heap, long tasks, CDP e contadores Emulator registrados; billing real não acessível |
| G5 — Testes | PASS local | Unitário, Playwright, volume, ociosidade e Firebase Emulator verdes; device tests reais continuam fora do ambiente |
| G6 — Integração | PASS local | Commits locais na `main`; documentação e rollback preparados; remoto e V2 não alterados |
| G7 — Produção | NOT_RUN | Portal serve 10.06; sync/piscadas reais e homologação física não autorizados |

## Revisão independente

Dois revisores independentes, em modo somente leitura, examinaram o diff. Foram corrigidos: sobrescrita de formulário, metadata-only com trabalho material, ausência de CAS no plano, leitura prematura do cache, render descartado sem rearme, baseline reenviado, retry de listener sem backoff, no-op visual e retry de plano reiniciado por deltas alheios. Não restou achado P0/P1 após as correções e os testes específicos.

## Produção observada

Consulta somente leitura em 01/12/2026: HTTP 200, `index.html` e Service Worker públicos servindo **10.06**. A versão 10.11 não foi publicada. Nenhum deploy, push, merge ou escrita em Firebase real foi executado.

## Git, integração e publicação

- Commits funcionais locais: `ef2ba4a5` (estabilização inicial), `995483c2` (convergência entre abas e volume) e `b5e9010f` (espera de inicialização nos testes de reload). Os commits documentais registram auditoria, métricas e esta consolidação.
- Branch: `main`; `origin/main` permanece em `5d9b6637`.
- `origin/v2` permanece em `7319faea`; não há PR aberto.
- Não houve push, merge remoto, deploy ou alteração de Firebase real.
- A V2 e as worktrees preexistentes não foram alteradas.
- A versão local é 10.11; a produção pública serve 10.06 e não foi alterada.

## Backup e rollback

Backup anterior:

```powershell
git bundle verify output\v1-sync-ui-backup-20261201\estudo-organizado-baseline-5d9b6637.bundle
```

Rollback de todos os commits locais desde o baseline, preservando histórico:

```powershell
git revert --no-edit 5d9b6637..HEAD
```

Para inspecionar sem aplicar: `git diff 5d9b6637..HEAD`. O bundle permite recuperar o baseline completo sem depender de conexão.

## Limitações e próximo passo

1. Medir reads/writes, CPU, memória e long tasks em dispositivo físico real.
2. Repetir o cenário “excluir Reta Final antiga/importar nova” com a geração e os dados reais, preservando backup.
3. Observar dez minutos de ociosidade após estabilização contra o Firestore real, sem limpar a outbox.
4. Validar o portal publicado somente após autorização explícita de push/deploy.
