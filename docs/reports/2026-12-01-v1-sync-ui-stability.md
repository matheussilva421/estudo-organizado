# Estudo Organizado V1 — Confiabilidade da Sincronização e Estabilidade da UI

**Data:** 01/12/2026 (atualizado em 02/12/2026)
**Versão local:** 10.12
**Baseline:** `5d9b6637d4b10d782cefc183e5dcea031b0917db`
**Commits funcionais:** `ef2ba4a5`, `995483c2`, `b5e9010f` e o commit de revisão final desta entrega
**Classificação:** `V1_SYNC_UI_RESIDUAL_DEFECTS_WITH_EVIDENCE`

## Resultado

A V1 passou a tratar alterações materiais e metadados de forma distinta, evitou reconstruções da interface para deltas já aplicados, preservou superfícies em edição e impediu que uma revisão remota da Reta Final sobrescrevesse uma alteração local concorrente. O indicador não entra em “Sincronizando” apenas porque um ACK foi concluído.

A validação local ficou verde em 3.250 testes unitários, 44 testes no Firebase Emulator e nos 207 cenários E2E. A execução foi dividida por ambiente: 194 cenários comuns passaram, 12 dependentes do Emulator foram repetidos com o Emulator, o cenário nativo skipped passou com Auth Emulator, e os 12 cenários multi-dispositivo/offline passaram. A janela real de 10 minutos foi repetida na build final 10.12. Nenhuma escrita foi feita em Firebase real.

Em 02/12/2026 a versão 10.12 foi publicada no Cloudflare Workers. O portal serve 10.12 no `index.html` e no Service Worker; o cache `estudo-organizado-v10.12` foi ativado, o reload offline funcionou e o portão de login permaneceu estável por 2 minutos sem requisições, mutações ou long tasks. Uma sessão Google autenticada carregou os dados reais com o indicador **“Tudo sincronizado”**: 4 editais, 348 eventos e 128 blocos da Reta Final. Em 600,7 s de ociosidade houve 0 mutações no conteúdo, 0 skeletons, 0 mudanças no indicador, 9 requisições `Firestore/Listen` e 2 long tasks de 54 e 53 ms. Um modal permaneceu aberto por 90 s com o texto preservado, e o scroll do dashboard ficou em 120 durante um render de fundo; a contagem de eventos não mudou.

## Preflight e preservação

- Checkout: `C:\Projetos\estudo-organizado`.
- `main` e `origin/main` estavam em `5d9b6637`; árvore inicial limpa.
- Worktrees existentes foram inventariados. O checkout da V2 não foi alterado.
- O checkpoint `.ai/CURRENT.md` era de julho, apontava para `3627b1d` e divergia do GOAL. O estado real do Git foi usado e a divergência foi registrada, sem retomar o trabalho antigo.
- O GOAL de 23/11 exigia autorização separada para produção, deploy, push/merge remoto e cutover. A publicação foi autorizada explicitamente em 02/12/2026; push e deploy foram executados após os gates locais.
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
14. **Save iniciado durante a leitura do cache.** O refresh verificava `saveTimeout` antes da leitura, mas não depois; uma edição local podia ser substituída pelo snapshot lido.
15. **Render adiado sem reemissão.** O componente recusava o render de fundo por foco, mas não avisava o worker; quando cache e memória já eram iguais, o refresh não reemitia o render.
16. **Ponteiro da Reta Final já aplicado em outra aba.** Se o cache compartilhado já correspondia ao ponteiro, o worker retornava sem atualizar a memória da aba atual.
17. **Scroll restaurado antes do dashboard assíncrono.** O dashboard de disciplina era carregado por import dinâmico e o scroll era restaurado antes de o conteúdo substituir a view.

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
- Um save que começa durante a leitura do cache é persistido antes do retry; a memória local não é substituída pelo snapshot antigo.
- `renderCurrentView` sinaliza `app:backgroundRenderDeferred`; o worker reemite o render quando o estado já está em memória e a interação terminou.
- Ponteiro da Reta Final já presente no cache agenda um refresh estável para atualizar a memória de outra aba.
- O scroll do dashboard é restaurado somente depois do import assíncrono e da substituição do conteúdo.
- Versão, Service Worker, precache e diagnóstico foram elevados para 10.12.

## Testes e evidências

| Verificação | Resultado | Evidência |
| --- | --- | --- |
| Suíte unitária `npm test` | PASS | 192 arquivos, 3.250 testes |
| Firebase Emulator | PASS | 8 arquivos, 44 testes Auth/Firestore |
| E2E de ociosidade real | PASS | 10 min na 10.12, 0 mutações, 0 skeletons, 0 requisições, 0 long tasks |
| E2E de volume no Chromium | PASS | 100, 500, 1.000 e 5.000 eventos |
| E2E comuns sem Emulator | PASS | 194 passed; 12 dependentes falharam por Emulator ausente e foram repetidos; 1 nativo skipped |
| E2E dependentes do Emulator | PASS | 12/12; 11 em lote + 1 isolado em processo limpo |
| Native SDK repetido com Emulator | PASS | 1/1; o cenário skipped da passagem comum passou com Auth Emulator |
| Cobertura E2E cumulativa | PASS | 207/207 cenários aprovados em execução dividida por ambiente |
| Importações de edital | PASS | 9/9 sem a variável do Emulator |
| `npm run lint` | PASS com avisos | 0 erros; 3.112 avisos preexistentes no repositório |
| `npm run bump:check` | PASS | `APP_VERSION 10.12` |
| `git diff --check` | PASS | sem erro de whitespace |
| `npm run format:check` | FAIL | 176 arquivos do projeto não são Prettier-conformes; não foi feita reformatação global fora do escopo |
| Produção publicada | PASS parcial | 10.12 no index/SW; deploy `3482d794-063e-4220-a44a-dafbffd7ea6e`; HTTP 200 |
| Produção offline e gate | PASS | Service Worker controlando; reload offline; 120 s de gate com 0 requisições/mutações |
| Produção autenticada — carga real | PASS | 4 editais, 348 eventos, 128 blocos; 10.12; “Tudo sincronizado” |
| Produção autenticada — ociosidade | PASS | 600,7 s; 0 mutações, 0 skeletons, 0 mudanças no pill, 9 Listen, 2 long tasks (54/53 ms) |
| Produção autenticada — UI | PASS | modal 90 s com texto preservado; scroll 120→120; 348→348 eventos |
| E2E sintético A→B (128 blocos) | FAIL | primeiro cliente e reload B convergem; segundo cliente novo fica no gate |
| Cenário destrutivo real | NOT_RUN | exclusão/importação da Reta Final não repetida para preservar os dados |
| Dispositivo físico | NOT_RUN | sem dispositivo/sessão real no ambiente |

RED/GREEN específicos:

- RED confirmou drenagem após evento metadata-only, refresh para delta não aplicado, spinner após ACK, skeleton na segunda renderização, formulário sobrescrito, backoff fixo, ponteiro lido antes da comparação, CAS de plano ausente e baseline sem rearme.
- GREEN confirmou cada contrato após a correção e após a regressão integral.
- O teste E2E de delta repetido envia 20 vezes a mesma revisão e mede **0 mutações** em `#main-content` e **0** chamadas a `applyRemoteOperation`.
- O teste E2E de formulário aberto confirma que o rascunho permanece, o modal continua aberto, o cache remoto é atualizado e o render é rearmado após fechar o modal.
- A divergência entre duas abas foi reproduzida: o cache compartilhado já tinha o valor da aba B, mas o worker descartava o delta como `pending`. O refresh passou a rodar após esse delta e a comparação estável evita redraw quando cache e memória são iguais.
- A revisão final reproduziu em RED: save iniciado durante a leitura do cache, render adiado não reemitido, ponteiro da Reta Final já aplicado no cache e scroll restaurado antes do dashboard assíncrono. Os quatro testes passaram após as correções.

## Firebase Emulator

- Firebase CLI 15.8.0 local, projeto `demo-estudo-v1-sync`.
- Temurin OpenJDK 21.0.13.1+2 portátil; JRE e ZIP temporários removidos após a execução.
- Comando: `firebase emulators:exec --only auth,firestore --project demo-estudo-v1-sync "npm run test:rules"`.
- 8 arquivos e **44 testes PASS**, cobrindo regras Firestore, Auth Emulator, segurança/generation, conflitos, Reta Final, migração e transações remotas.
- Benchmark Emulator: bootstrap de 242 documentos em 224,0 ms; edição incremental em 46,1 ms com 5 leituras e 2 escritas contra snapshot legado de 132,6 ms e 44.425 bytes.
- Ao executar multidispositivo e offline num único processo, o emulador retornou `RESOURCE_EXHAUSTED` ao acumular listeners; 11 cenários passaram no lote e o 12º passou isoladamente em um processo limpo.

## Navegador, ociosidade e volume

A janela real de 10 minutos foi executada após todas as correções, na build final 10.12, com dados sintéticos, 20 deltas já correntes antes da espera e monitoramento por `MutationObserver`, `PerformanceObserver` e escuta de requisições.

| Métrica | Resultado |
| --- | ---: |
| Mutações em `#main-content` | 0 |
| Skeletons observados | 0 |
| Requisições durante a ociosidade | 0 |
| Long tasks | 0 |
| Chamadas a `applyRemoteOperation` | 0 |
| Memória JS | 8,32 MB → 7,18 MB |

As métricas CDP da mesma janela registraram `TaskDuration` 0,0584 s, `ScriptDuration` 0,0108 s, 1 layout e 9 recálculos de estilo; sem long tasks. As capturas antes/depois têm o mesmo SHA-256 e acompanham o ZIP.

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
| Produção | Deploy e portal | 10.12, SW/offline/gate | PASS parcial; dados reais NOT_RUN |

## Gates

| Gate | Estado | Justificativa |
| --- | --- | --- |
| G1 — Dados | PASS local | Backup Git verificado, testes de perda/atomicidade verdes; dados reais não foram acessados nem alterados |
| G2 — Sincronização | PASS | 10 min locais e 10 min autenticados reais com 0 mutação, 0 loop e indicador estável; 9 Listen em 600 s |
| G3 — Interface | PASS | Zero skeleton; 0 mutações no conteúdo; modal/texto e scroll preservados na sessão real |
| G4 — Desempenho | PASS com ressalva | 9 Listen e 2 long tasks (54/53 ms) em 10 min reais; billing real não acessível |
| G5 — Testes | PASS local | Unitário, Playwright, volume, ociosidade e Firebase Emulator verdes; device tests reais continuam fora do ambiente |
| G6 — Integração | PASS | Commits publicados em `origin/main`; documentação e rollback atualizados; V2 preservada |
| G7 — Produção | PASS parcial com P0 residual | 10.12, SW/offline, carga real e ociosidade autenticada PASS; segundo cliente após A→B falha no bootstrap |

## Revisão independente

Três revisores independentes, em modo somente leitura, examinaram o diff. Os dois primeiros orientaram as correções de sobrescrita de formulário, metadata-only com trabalho material, CAS do plano, leitura prematura do cache, baseline reenviado, retry de listener sem backoff, no-op visual e retry de plano reiniciado por deltas alheios. A revisão final, após o último ajuste entre abas, encontrou 1 P1 e 3 P2: save durante a leitura do cache, render adiado não reemitido, ponteiro da Reta Final já aplicado em outra aba e scroll restaurado antes do dashboard assíncrono. Os quatro foram reproduzidos em RED, corrigidos e cobertos por testes; não restou P0/P1 aberto após as correções.

## Produção publicada

- Push: `5d9b6637..a2f50701` para `origin/main` em 02/12/2026.
- Deploy Cloudflare: versão `3482d794-063e-4220-a44a-dafbffd7ea6e`.
- `index.html` e Service Worker públicos servindo **10.12**; HTTP 200.
- Cache do Service Worker: `estudo-organizado-v10.12`; controle após reload confirmado.
- Reload offline: PASS, sem erros de console ou requisições falhas.
- Portão sem login: `blocked` estável por 120 s, com 0 requisições, 0 mutações, 0 skeletons e 0 long tasks.
- Nenhuma escrita em Firebase real, nenhum dado acadêmico lido ou alterado.
- Sessão autenticada: 4 editais, 348 eventos, 128 blocos da Reta Final.
- Ociosidade autenticada: 600,7 s, 0 mutações, 0 skeletons, 0 mudanças no indicador, 9 `Firestore/Listen` e 2 long tasks (54/53 ms).
- Modal de 90 s com texto preservado; scroll do dashboard 120→120; contagem de eventos 348→348.

## Achado residual P0 — segundo cliente após substituição A→B

O cenário sintético de 128 blocos no Auth/Firestore Emulator foi executado pela interface real. O cliente A importou A, sincronizou, excluiu o plano pela UI, importou B imediatamente, convergiu, recarregou e permaneceu em B. Os 128 blocos remotos de B foram confirmados e nenhum ID de A apareceu entre eles.

Um segundo contexto novo, autenticado no mesmo UID, ficou bloqueado no gate com “Não foi possível validar a geração remota”. O bootstrap retornou `V1_BOOTSTRAP_FAILED`; a validação direta encontrou `Invalid V1 backup at /: record topology or sanitation mismatch`. A baseline remota tinha 264 registros e a reconstrução 265, com `meta:planejamentoArquivado` extra e divergência em `edital:ed_1` e `meta:planejamento`. No edital, `disciplinas[0]` existe no registro remoto, mas fica `null` na árvore reconstruída.

Isso é um defeito material de integridade/bootstrap após substituição da Reta Final: o cliente que executou a operação continua funcionando, mas um cliente novo pode não conseguir abrir a geração. Nenhum dado real foi usado; o achado é 100% sintético e reproduzível no Emulator.

Evidência: `output/v1-final-closeout/reta-replacement-128-failure.json`.

## Git, integração e publicação

- Commits funcionais: `ef2ba4a5` (estabilização inicial), `995483c2` (convergência entre abas e volume), `b5e9010f` (espera de inicialização nos testes de reload) e `e9a95a28` (correções da revisão final/10.12). Os commits documentais registram auditoria, métricas e esta consolidação.
- Branch: `main`; `origin/main` recebeu `a2f50701` e os commits documentais seguintes.
- `origin/v2` permanece em `7319faea`; não há PR aberto.
- Push e deploy foram executados; não houve merge remoto, PR ou alteração de Firebase real.
- A V2 e as worktrees preexistentes não foram alteradas.
- A versão local e a produção pública são 10.12.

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

## Armazenamento

- Espaço inicial: aproximadamente 248 GiB livres.
- Espaço final: **242,87 GiB livres**.
- Pacote ZIP final: **383.079 bytes**; `output/` mediu 18.812.895 bytes.
- Temporários removidos: JRE/Emulator (200,96 MB), `firestore-debug.log` e `test-results`.
- `node_modules` (588 MB), `.git` (46 MB) e `output` (19 MB) foram medidos; não há resíduo volumoso no projeto.
- A variação de aproximadamente 5,1 GiB ocorreu fora do workspace e não foi atribuída a dados do app. Nenhum IndexedDB, localStorage, cache, outbox ou dado acadêmico foi limpo.

## Limitações e próximo passo

1. Medir reads/writes, CPU, memória e long tasks em dispositivo físico real.
2. Corrigir o P0 de bootstrap após substituição A→B: a árvore remota não reconstrói `edital.disciplinas[0]` e sobra `meta:planejamentoArquivado`; um segundo cliente novo fica no gate. O teste sintético reproduz o defeito.
3. Repetir o cenário destrutivo “excluir Reta Final antiga/importar nova” com backup e dados reais somente após corrigir o P0; não foi executado para preservar os 128 blocos atuais.
4. A ociosidade autenticada de 10 minutos foi concluída; falta apenas medir um dispositivo físico real.
5. A confirmação independente posterior às quatro correções finais não foi concluída; a evidência dessa rodada é automatizada (RED/GREEN, E2E e ociosidade).
