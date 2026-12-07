# Estudo Organizado V1 — Simplificação definitiva: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** substituir o protocolo próprio de replicação da V1 por sincronização Firestore-first, com persistência nativa, dois botões manuais, backup independente, paridade funcional e transição segura; encerrar o desenvolvimento após a homologação.

**Architecture:** Firestore é a autoridade dos dados confirmados; a projeção local é utilizável offline e as escritas normais passam por um único SDK. Repositórios por entidade preservam regras de negócio, Cloudflare/JSON são backups, e o legado permanece somente para leitura/recuperação após cutover autorizado. Não manter dois motores de escrita ativos.

**Tech Stack:** JavaScript ES modules/PWA existente, Firebase JS (package.json `^12.12.1`, versão efetiva pelo lockfile), IndexedDB/persistentLocalCache/persistentMultipleTabManager, Cloudflare Workers/KV, esbuild, Vitest, Firebase/Auth Emulator e Playwright.

**Spec:** `ESTUDO-ORGANIZADO-V1-SPEC-SIMPLIFICACAO-v1.0.md` (SPEC aprovada integralmente em 07/12/2026; copiar sem alterações para `docs/superpowers/specs/2026-12-07-v1-sync-simplification-design.md` no workspace do executor, quando autorizado).

**Estado:** `SPEC_APPROVED / PLAN_PENDING_APPROVAL / IMPLEMENTATION_NOT_STARTED`. ID `V1_SYNC_SIMPLIFICATION`. Data 07/12/2026. Destino previsto deste documento: `docs/superpowers/plans/2026-12-07-v1-sync-simplification.md`. Este arquivo é um plano para revisão; não autoriza implementação, commit, push, deploy, mudanças nas Rules ou migração real. Nenhuma tarefa foi executada nesta conversa.

## Global Constraints

- D01–D12 e I1–I8 da SPEC são vinculantes. V1 exclusivamente; preservar V2, MyBacklogV2 (somente referência read-only), funcionalidades, formatos, dados e capacidade suportada.
- `FIRESTORE_SPARK_ONLY` e `CLOUDFLARE_FREE_ONLY`; nenhum billing, Blaze, TTL/PITR/backups gerenciados pagos, serviço pago ou novo motor de replicação.
- Firestore: fonte canônica de dados confirmados; cache/projeção local pode conter pendências mais novas. Cache não é backup. Nunca representar dados desconhecidos como coleção vazia.
- Um único escritor ativo por entidade/geração; nenhuma gravação por listener, render, hidratação ou metadado sem intenção; IDs estáveis por intenção; sem perda silenciosa de pendências, exclusões ou conflitos; UID/projeto isolados.
- UI existente, indicador único: **Tudo sincronizado**, **Sincronizando**, **Salvo neste dispositivo**, **Atenção necessária**. Dois botões: **Sincronizar Firestore**, **Sincronizar Cloudflare** (subtexto **Backup independente**). Restauração separada, com prévia e confirmação. JSON e Drive existentes preservados.
- Não reduzir limite funcional da baseline; validar limite real no preflight; ampliação acima de 256 não é objetivo obrigatório. Planos maiores preexistentes não podem ser truncados.
- Main-first; preferir isolamento temporário para a prova; sem Actions novas, sem PR desnecessário, sem force/reset destrutivo, sem excluir trabalho exclusivo, sem limpar storage ou dados reais.
- G0: SPEC já aprovada; Writing Plans e GOAL exigem aprovação antes de implementar. G4: autorização humana específica de cutover, Rules/infraestrutura, migração real, ativação em produção. D07 não autoriza mutação real. G7: remoção de dados remotos antigos exige autorização separada.
- Testes destrutivos exclusivamente em Emulator/perfis sintéticos. Produção autenticada: somente verificações não destrutivas. Nunca testar esgotamento real de quota. Não testar login/backup com credenciais particulares exportadas.
- Evidência > quantidade de testes. Zero P0/P1 comprovado aberto na release; zero escrita redundante após estabilização em 10 min, zero reconstrução global por status; sem regressão material de consumo/latência; um único replicador ativo. Sem metas arbitrárias de linhas removidas ou novas funcionalidades.
- Quando um gate externo bloquear, interromper somente a ação proibida. Continuar atividades independentes seguras; não chamar NOT_RUN de PASS. Sem nova rodada ilimitada de otimização.

## Review Focus

Cinco classes de falha de maior risco, cobertas explicitamente nas tarefas indicadas:

1. Cliente antigo offline volta depois do corte, com escrita pendente ou endpoint legado: fence efetivo e recuperação sem descartar intenção (T12/T13/T15).
2. Escrita rejeitada depois do reload, após projeção otimista: recuperação durável ou estado de atenção, nunca falso ACK (T03/T04/T08).
3. Cache frio/parcial ou cache de UID anterior confundido com estado completo: sem exclusões, backup completo ou vazamento (T02/T04/T09).
4. Dois dispositivos enviam snapshots Cloudflare enquanto KV propaga versões diferentes: cópias identificáveis e verificáveis, sem overwrite cego (T10).
5. Update de SW ou encerramento durante operação de negócio: versão coerente e persistência comprovada, sem recarga compulsória, perda de timer ou plano parcial (T06/T11/T13).

---

## 1. Estado verificado e mapa de arquivos

Consulta read-only GitHub de 07/12: main V1 `0b50d74bc1bb3eade28019d3d78d8cc447f7de7a`, baseline 10.21. V2 último SHA conhecido `7319faea783d3dab3120ce6cb6a56ce5faae8a8d`. Workspace esperado `C:\Projetos\estudo-organizado`. Reconfirmar local, remoto, branches, PRs, versões e deploy no início da execução. Não assumir que os quatro branches históricos e zero PRs continuam iguais. Produção: `https://estudo-organizado.matheussilva421.workers.dev/`.

Descoberta que orienta o plano: `src/js/firebase/firebase-client.js` já usa `initializeFirestore`, `persistentLocalCache` e `persistentMultipleTabManager`; não duplicar inicialização. `scripts/firebase-bundle-entry.js` já exporta os três e `onSnapshot`, `setDoc`, `writeBatch`, `getDocsFromServer`, `runTransaction`, `serverTimestamp`; acrescentar apenas APIs necessárias (p.ex. `updateDoc`, `deleteDoc`, `waitForPendingWrites`, `getDocFromServer`, `getDocsFromCache`) se o SDK instalado confirmar suporte. Regenerar `src/vendor/firebase-client.bundle.js` via `npm run build:firebase`, não editar bundle minificado. `playwright.config.js` bloqueia SW por padrão. `firebase.json` define Auth 9099/Firestore 8085; o teste nativo legado contém fallback Auth 9097, portanto fixar hosts efetivos no harness, sem confiar em defaults divergentes.

| Arquivo/diretório existente | Responsabilidade e intervenção prevista |
|---|---|
| `src/js/firebase/firebase-client.js`, `scripts/firebase-bundle-entry.js`, `scripts/build-firebase-bundle.mjs` | Reutilizar singleton, persistência, Auth, bundle e conexão Emulator. |
| `src/js/sync/v1-next/{contracts,backup-codec,local,remote,bootstrap,worker,status,reta-final,rate-limit}.js` | Inventário, leitor de legado e recuperação; não apagar stores/recibos. |
| `src/js/store.js`, `src/js/store/{indexeddb,normalize-state,export-state,boot-recovery,reta-final-commit,reta-final-draft-store,reta-final-history-store}.js` | Adaptar fronteira de persistência/intenções; preservar rascunhos, histórico e backups. |
| `src/js/main.js`, `src/js/app.js`, `src/js/components.js`, `src/js/app/{boot-reconciliation,save-status,interaction-state,navigation}.js` | Selecionar autoridade, projeção, status e render incremental. |
| `src/js/views/reta-final-import.js` e handlers mapeados em T01 | Manter formato e comportamento de importação/substituição. |
| `src/js/sync/{manual-sync,sync-center,sync-status-ui,firestore-sync-engine}.js`, `src/js/views/config/{sync-center,sync-dialogs,backup-settings}.js` | Dois botões, quatro estados, reduzir controles avançados do fluxo normal. |
| `src/js/cloud-sync.js`, `src/js/backup-restore.js`, `src/js/drive-sync.js`, `scripts/cloudflare-worker.js` | Backup completo, upload manual não destrutivo e restauração explícita. Ação `forceCloudflareSync` existente deve ser auditada; não invocar cegamente se faz pull/merge. |
| `src/sw.js`, `src/js/sw-register.js`, `src/index.html`, `scripts/bump-cache.mjs` | Cache coerente, update seguro, versão e offline. |
| `firestore.rules`, `firestore.indexes.json`, `firebase.json` | Modelo de autorização/fence e testes. Alterações somente locais antes de G4. |
| `wrangler.jsonc`, `worker/index.js` | Hosting da V1. Config observada não tem KV; backup usa Worker separado e `ESTUDO_KV`. |
| `tests/e2e/v1-next-t11-harness.js`, `tests/e2e/v1-next-native-sdk.spec.js`, `tests/emulator/v1-next-*.test.js` | Harness e evidências da baseline; reaproveitar sem confundir SDK nativo usado pelo legado com novo motor. |

### Unidades novas propostas (nomes para o plano, não arquivos existentes)

Criar sob `src/js/sync/simple/` somente se não houver função equivalente reaproveitável. Os nomes das interfaces abaixo fixam contratos entre tarefas; implementação interna fica a cargo do executor. Se a inspeção mostrar nome existente equivalente, registrar mapeamento no plano e adaptar os testes sem criar duplicação.

| Unidade | Contrato |
|---|---|
| `repository.js` | Escritas explícitas e assinaturas por entidade, único ponto de I/O do modelo novo. |
| `projection.js` | Deltas e completude por coleção, sem efeitos de escrita. |
| `recovery.js` | Rascunho recuperável mínimo para intenções que podem ser rejeitadas/perdidas, sem sender automático. Reutilizar persistência local existente. |
| `domain-commands.js` | Contratos de ações e unidade de negócio (Reta Final incluída). |
| `session.js` | Sessão/UID, autoridade, lifecycle dos listeners e seleção exclusiva do modo. |
| `status.js` | Função pura para quatro estados e manual Firestore. |
| `backup.js` | Snapshot consistente, manifesto e validação; transporte permanece em `cloud-sync.js`. |
| `migration.js` | Conversão pura, classificação de pendências, verificação; não importado no fluxo cotidiano exceto recuperação autorizada. |
| `scripts/simple-sync-migration.mjs` | CLI de dry-run/relatório e operação explicitamente autorizada; nenhuma execução real implícita. |

Modelo candidato para prova: namespace separado `users/{uid}/v1SimpleNamespaces/{generation}` com coleções de entidade `editais`, `disciplinas`, `eventos`, `habitos`, `retaFinalBlocos`, `meta`, e proteção de exclusão somente onde exigida. Documento de controle `users/{uid}/v1SimpleControl/current` (estado/geração, não fonte adicional de dados). Reusar IDs e codec legado onde seguro. Esta é proposta de isolamento, não aprovação de esquema de produção. `firestore.rules` atual contém caminhos legados `snapshots`, `syncMeta`, `entities`, `v1SyncControl/current`, `v1SyncNamespaces/{generation}` e `operations`; sua compatibilidade/fencing é requisito, não suposição. T01 fixa mapa semântico completo (incluindo dados em meta, campos aninhados, chaves codificadas, revisões, tombstones, histórico), T12 valida ou revisa proposta de namespace sem alterar direção aprovada. Não introduzir armazenamento duplicado ativo.

### Tipos de contrato (JS/JSDoc)

- `Scope = {uid:string, generation:string}`; `Kind =` coleção de domínio allowlisted no mapa T01; `Ref = {kind:Kind,id:string}`.
- `Record = {kind,id,data}` (data JSON válido de domínio, sem credencial); o adapter decide projeção para shape da V1 e preserva IDs. Campos temporais/revisão estritamente necessários pertencem ao contrato de domínio; não inventar revisão universal.
- `Delta = {kind, changes:[{type:'added'|'modified'|'removed',id,data?}], fromCache:boolean, hasPendingWrites:boolean, initialized:boolean}`.
- `Command = {intentId:string, scope:Scope, writes: [{op:'create'|'patch'|'delete',ref:Ref,data?:object}], domain:string}`; IDs e intenção estáveis antes da primeira tentativa. Um comando de múltiplos documentos não pressupõe caber em um batch.
- `WriteResult = {intentId, state:'confirmed'|'pending'|'rejected'|'unknown', reason?:string}`; aceitar localmente não equivale a confirmação.
- `Completeness = {scope, expectedKinds, initializedKinds, serverSeenKinds, complete:boolean, fromCache:boolean, pending:boolean, reason?:string}`. Completude de snapshot offline requer baseline conhecida completa e verificação de disponibilidade dos registros esperados, não apenas `fromCache`/contagem; se não puder provar, `complete:false`.
- `BackupEnvelope = {schemaVersion, backupId, createdAt, scope, completeness, pendingUnconfirmed, data, contentHash}`; compatibilidade com JSON existente via adapter; envelope de recuperação separado/protegido se necessário. Hash canônico exclui seu próprio campo, usa serialização estável e versão de algoritmo; nunca inclui tokens.

## 2. Execução e comandos

Plano destinado ao Codex no workspace real, após GOAL aprovado. TDD em cada tarefa funcional: criar teste RED, executar e conferir que falha pelo requisito (não erro de ambiente), implementar mínimo, executar GREEN, revisar diff e criar commit pequeno com os arquivos daquela tarefa. Baseline/homologação/gates usam testes de caracterização e evidências, não RED artificial. Checkboxes registram trabalho; não forçar commit vazio. Commits agrupados quando inseparáveis; sem push experimental. Não misturar código de legado ativo e novo modo no mesmo fluxo de produção.

Comandos reais verificados em `package.json` e configs:

```powershell
npm run test:unit -- tests/unit/simple-repository.test.js
npm run test:rules -- tests/emulator/simple-rules.test.js
npm run test:e2e:release -- tests/e2e/simple-multidevice.spec.js
npm run build:firebase
npm run bump:check
npm run lint
npm test
npm run test:rules
npm run test:e2e:release
git diff --check
```

Antes de usar, verificar arquivos/scripts no HEAD e infraestrutura. `test:rules` usa `vitest.emulator.config.js` (inclui `tests/emulator/**/*.test.js`); `test:e2e:release` usa projeto chromium, workers=1. Executar CLI Firebase instalada e autenticada somente quando necessário; para testes `firebase emulators:exec --project demo-estudo-simple --only auth,firestore "npm run test:rules"` (ou CLI local equivalente) com hosts explícitos `127.0.0.1:9099`, `127.0.0.1:8085`; usar comandos separados para E2E ou harness com emuladores já ativos. Não usar flags/ambiente de produção. T01 cria guard local que exige projeto `demo-*`, endpoints loopback e bloqueia acesso remoto em perfil destrutivo; validar rotas também para Auth, SW e Worker de backup de teste. Nenhuma limpeza em perfil real.

Novos nomes de testes abaixo são previstos, não existentes. Comandos dirigidos após criação de cada arquivo. Para SW criar config dedicada `playwright.simple-pwa.config.js`, importando config existente e selecionando Chromium com `serviceWorkers:'allow'`, contexto/perfil sintético dedicado, sem burlar CSP da produção; se harness exigir bypassCSP local, limitar a loopback. Usar `npx playwright test --config playwright.simple-pwa.config.js tests/e2e/simple-pwa.spec.js --workers=1`. Capturar resultados associados ao SHA, versão, fixture, ambiente, falhas e skipped. Sem Actions novas; não executar `npm run ci` como substituto da verificação local nem formatar todo repo por avisos anteriores.

## 3. Fases, dependências e checkpoints

| Fase | Tarefas | Entrega independente | Gate |
|---|---|---|---|
| P0 — Preservação | T00–T01 | Baseline protegida, mapa de paridade, harness e referência mensurada | G1 |
| P1 — Motor simples | T02–T05 | SDK/projeção/repositório/commands + prova básica isolada | G2 parcial |
| P2 — Produto e fallbacks | T06–T11 | Todas as jornadas, status, botões, backup, PWA, performance | G2 |
| P3 — Migração segura | T12–T14 | Conversão, fence, rollback, revisão e pacote de autorização | G3 e solicitação G4 |
| P4 — Transição real | T15–T16 | Cutover e homologação não destrutiva | G4 obrigatório antes de T15; G5/G6 |
| P5 — Encerramento | T17–T18 | Legado inativo, Git limpo, ZIP, freeze | G7 |

Tarefas P1/P2 isoladas podem continuar se acesso externo de G1 estiver indisponível, mas não marcar G1/G2 integralmente concluídos e não importar dados reais nem migrar. Dependências de segurança não podem ser puladas. G4 exige autorização específica após evidência, mesmo quando GOAL geral for aprovado. P4/P5 não podem ser automatizadas de maneira a contornar o gate. Remoção de dados remotos não faz parte do plano autorizado por padrão.

---

## P0 — Preflight, proteção e baseline

### T00 — Inventário e backup (G1)

**Files:** ler `package.json`, lockfile, `wrangler.jsonc`, `worker/index.js`, `firestore.rules`, `firebase.json`, `.ai/CURRENT.md` (ou equivalente), relatórios/specs existentes; reutilizar `scripts/verify-v1-backup.mjs`. Evidência em área local fora do Git quando privada.

**Interfaces:** produz `baseline` (SHA, versão, deploy, projeto, namespace, SDK, hosts, dispositivo/perfil, paths de evidência), `backupInventory` (hashes, escopo, completude, pendências, restore validado, local protegido). Consome SPEC e GOAL autorizado.

- [ ] `git status --short --branch`; `git fetch origin` sem merge automático; `git rev-parse HEAD`; `git rev-parse origin/main`; `git rev-list --left-right --count origin/main...HEAD`; `git branch -avv`; `git worktree list`; inventariar PRs/proteções remotas e V2. Registrar trabalho exclusivo e HEAD de origem. Não resetar, não trocar de branch se houver mudanças do usuário sem preservação.
- [ ] Confirmar release servida, cache, SW, APP_VERSION, deploy, Firebase e Worker de backup efetivos, planos e autenticação sem mostrar credenciais; comparar quotas oficiais e acesso ao console. Confirmar dispositivos que já possuem dados locais e versão de cada cliente, inclusive offline conhecido. Não confundir worker/index com backup separado.
- [ ] Criar backup Git recuperável, p.ex. `git bundle create <arquivo-protegido> --all` e `git bundle verify <arquivo-protegido>`, preservar arquivos untracked/dirty à parte sem staging indiscriminado. Guardar deployment de referência e parâmetros para rollback.
- [ ] Quando autorizado e acessível, exportar snapshots consistentes por dispositivo/UID e remoto, inclusive outbox, conflitos, recibos, tombstones, revisões e metadados; validar hash e restauração em ambiente isolado. Backup real não entra em Git/ZIP de evidência. Não promover export incompleto a baseline íntegra; se não acessível, G1 BLOCKED específico e cutover proibido.
- [ ] Registrar ambiente local, versão SDK do lockfile, CLI, scripts e limites. Salvar registro de estado único. Resultado G1 com evidências de recuperação, não só cópia Git. Nenhuma alteração funcional neste item.

### T01 — Mapa de paridade, harness seguro e benchmark de referência

**Files:** ler `src/js/sync/v1-next/{contracts,backup-codec,remote,local}.js`, stores, `src/js/views/`, handlers reais e regras; adaptar `tests/e2e/v1-next-t11-harness.js` somente se necessário; criar `tests/e2e/simple-harness.js`, `tests/unit/simple-harness-guard.test.js`, evidência `MAPA-ENTIDADES-E-ROTAS.md` e matriz A01–A20.

**Interfaces:** `assertIsolatedEnvironment({projectId,authHost,firestoreHost,backupUrl}) -> void` (lança se não demo/loopback); `createSimpleHarness(options) -> fixture/controllers` reutiliza ambiente e UIDs sintéticos; `canonicalBusinessState(snapshot) -> records` a partir de mapa de codecs/shape existente, ordenado por tipo e ID.

- [ ] Mapear cada função da V1 e seus campos/IDs, relações, create/update/delete/derivação, offline, invariantes, origem, caminho de gravação e teste existente. Incluir slots nulos, `planejamentoArquivado:null`, calendário, histórico, cronômetro, hábitos, assuntos, configurações de domínio versus operacionais, Drive e JSON. Descobrir os handlers de `saveStateToDB`, cloud manual/auto e sincronização disparada por `stateSaved`; fixar tabela de consumidores reais antes de codar adapter. Classificar cada mecanismo legado: SDK / domínio / recuperação / desativar. Fixar limite de importação na baseline e formato real.
- [ ] RED `rejects_production_or_non_loopback`: projeto real ou host não loopback lança; `accepts_demo_loopback`: projeto demo e hosts locais passam; `rejects_real_backup_url`: transporte de backup externo negado no harness. Run `npm run test:unit -- tests/unit/simple-harness-guard.test.js`.
- [ ] Implementar guard, interceptar rede de teste para impedir endpoints Firebase/Worker reais, autenticar UID sintético e preparar fixtures A/B, dependências, histórico, dados legados, conflitos/pendências. Perfis nunca reutilizam conta pessoal; não limpar storage no app real. GREEN mesmo comando. Commit `test: isolate simplified sync harness`.
- [ ] Caracterizar baseline: mesma fixture para abertura fria/quente, CRUD, A→B 128 e capacidade suportada (256 se confirmado), reload offline, dois clientes, ociosidade 10 min após convergência, contagem de writes/reads/documentos/bytes/latência/long tasks e renderizações. Reaproveitar evidências compatíveis, medir novamente se método diferente. Guardar importação A, exclusão A e importação B separadas; não equiparar ACKs/requests a documentos faturáveis. Benchmark em Chromium sem Update on reload; perfis com e sem SW identificados. Não iniciar otimização por hipótese.

## P1 — Motor simples em ambiente isolado

### T02 — Singleton Firebase e sessão de escopo

**Files:** `src/js/firebase/firebase-client.js`, `scripts/firebase-bundle-entry.js`, `src/js/sync/simple/session.js`; `tests/unit/simple-session.test.js`, `tests/e2e/simple-session.spec.js`.

**Interfaces:** `openSimpleSession({services,scope,mode,gate}) -> {scope,db,dispose()}`; `mode` é `legacy` ou `simple`, seleção exclusiva. `dispose()` remove listeners/handlers de sessão; auth epoch impede aplicação tardia após troca UID. Usar `initFirebaseServices()` existente. Produz serviço e escopo para T03–T05.

- [ ] RED `initializes_sdk_once`, `no_dual_writer_start`, `late_uid_a_callback_is_ignored`, `cold_offline_never_becomes_empty_remote`, `persistence_failure_is_not_durable`, `logout_preserves_unresolved_intents`. Assert mesma instância/uma inicialização; zero writes para UID B a partir de A; cache frio = desconhecido; falha de persistência = atenção, não salvo. Run `npm run test:unit -- tests/unit/simple-session.test.js`.
- [ ] Reusar persistência e multiaba já configuradas; verificar versão/API do bundle e adicionar exports estritamente necessários. Não chamar `getFirestore` antes de initialize. Configurar modo novo apenas no harness até G4; não duplicar listeners nem usar flag frontend como fence. Suspender logout destrutivo quando pendências não recuperáveis; esconder imediatamente projeção do UID anterior e preservar dados isolados; callbacks identificam escopo. Testar falha do cache, disponibilidade real e solicitação de persistência do navegador quando pertinente. Não prometer imunidade à evicção.
- [ ] GREEN unit; `npm run build:firebase`; E2E `npm run test:e2e:release -- tests/e2e/simple-session.spec.js` (Auth Emulator real). Testar multiaba e perfil persistente com reload/reopen; não usar perfil efêmero para provar sobrevivência após fechamento. Commit `feat(sync): reuse persistent Firebase session in isolated simple mode`.

### T03 — Repositório de documentos e recuperação de rejeições

**Files:** criar/reusar `src/js/sync/simple/{repository,recovery}.js`; stores locais existentes; `tests/unit/simple-repository.test.js`, `tests/emulator/simple-repository.test.js`, `tests/e2e/simple-recovery.spec.js`.

**Interfaces:** `createSimpleRepository({db,scope,recovery}) -> {submit(command):Promise<WriteResult>, subscribe(kind,callback):unsubscribe, confirmPending():Promise<void>}`; `subscribe` entrega Delta; `confirmPending` usa `waitForPendingWrites` sem afirmar sucesso global; `saveRecoveryDraft(command) -> Promise<void>` (durável, UID/intentId), `reconcileRecoveryDraft(intentId,evidence) -> Promise<WriteResult>`, `listRecoveryDrafts(scope) -> Promise<...>`. Rascunho é material de recuperação, não fila de upload; nenhum loop de replay próprio.

- [ ] RED `patch_independent_fields_survive`, `stable_intent_id_on_retry`, `deleted_record_not_recreated_by_patch`, `subscribe_never_writes`, `reject_after_reload_preserves_intent`, `ambiguous_ack_does_not_create_new_id`, `local_storage_failure_not_saved`, `duplicate_submit_single_intent`. Assert campos independentes preservados, `updateDoc` em removido falha em vez de `set` recriar, zero writes por listener, rejeição preserva dados recuperáveis, mesmo ID após tentativa, falha local não retorna sucesso. Run `npm run test:unit -- tests/unit/simple-repository.test.js`.
- [ ] Implementar `submit` por documento: create com ID estável, patch só campos alterados, delete conforme contrato do domínio; batches para unidade coerente, nunca `getDocs` global pós-write. Não retry com ID aleatório; regras devem proteger append-only de sobrescrita/ressurreição e distinguir create legítimo de patch. SDK é único replicador. No-op não gera write. Não usar confirmação de timeout como rejeição definitiva.
- [ ] Proteger intenção em fronteiras onde rejeição/reload do SDK poderia perder alteração: rascunho de recuperação mínimo, gravado antes de submit se exigido para garantir preservação, com status/evidência e escopo. Sem scheduler, retry autônomo, recibos por operação remotos, ou segunda fila. Se promessa antiga desaparecer no reload, usar estado de servidor/metadados e comparação da intenção; se resultado ambíguo, preservar rascunho e indicar atenção, sem reaplicar automaticamente. Limpar rascunho somente quando confirmação/equivalência segura ou decisão informada; não tratar snapshot otimista como prova de commit durável. Se storage falhar, manter dados acessíveis e informar; não descartar.
- [ ] GREEN unit; Emulator `npm run test:rules -- tests/emulator/simple-repository.test.js`; E2E recuperação com perda de resposta após commit e rejeição após reload, quotas simuladas, UID trocado. Commit `feat(sync): entity writes and recoverable rejected intent`.

### T04 — Projeção incremental e completude

**Files:** `src/js/sync/simple/projection.js`, `src/js/store.js`, `src/js/store/normalize-state.js` (somente fronteira necessária), `tests/unit/simple-projection.test.js`, `tests/e2e/simple-multidevice.spec.js`.

**Interfaces:** `applyDelta(projection,delta) -> {projection,changedKinds,completeness}` (pura); `toViewState(projection,localUiState) -> existingStateShape`; `getCompleteness(projection) -> Completeness`; `captureConsistentState(projection) -> {data,completeness}` (sem I/O, não confundir ausência com vazio).

- [ ] RED `cache_cold_unknown_does_not_delete`, `partial_snapshot_cannot_claim_complete`, `metadata_only_delta_no_domain_change`, `removed_record_updates_only_its_kind`, `duplicate_delta_noop`, `baseline_eviction_invalidates_complete`, `two_uids_no_shared_projection`. Assert zero mutações derivadas em remoto, ausência de coleção desconhecida não remove estado, delta de meta não invalida conteúdo, perda de documento esperado impede backup completo. Run `npm run test:unit -- tests/unit/simple-projection.test.js`.
- [ ] Aplicar `docChanges()` por kind/ID com snapshots e metadados, distinguir baseline inicial do servidor, cache incompleto e estados posteriores. Manter manifesto de escopo/IDs de baseline completa localmente apenas se necessário; invalidar sob mudanças, falta de registros, troca de geração, conta, schema ou evicção. Não obrigar fetch remoto para cada export; se completude offline não comprovada, não declarar completa. Transformar em shape da V1 sem regravar/rematerializar eventos só por hidratação. Preservar estado de UI/operacional local.
- [ ] GREEN unit; E2E dois clientes, primeiro acesso sem cache e cache parcial/offline, delta externo e próprio, duas abas. `npm run test:e2e:release -- tests/e2e/simple-multidevice.spec.js`. Commit `feat(sync): incremental projection with completeness tracking`.

### T05 — Comandos de domínio e paridade CRUD

**Files:** `src/js/sync/simple/domain-commands.js`, `src/js/store.js`, `src/js/store/indexeddb.js`, handlers identificados em T01, `src/js/app/boot-reconciliation.js`; `tests/unit/simple-domain-commands.test.js`, `tests/e2e/simple-domain.spec.js`.

**Interfaces:** `buildCommand({scope,intentId,action,input,projection}) -> Command | null` (null = no-op); `executeCommand(command,repository) -> Promise<WriteResult>`; `action` enumerada pelo mapa T01: CRUD de entidade, sessão, progresso, recorrência, import/delete/substitute; Reta Final multi-lote detalhada em T06. Estado UI pode ser otimista; origem da ação explícita. Persistência local de rascunho/operacionais não dispara envio remoto.

- [ ] RED `same_value_no_write`, `hydration_never_sends`, `history_append_stable_id`, `delete_then_stale_edit_no_resurrection`, `independent_fields_patch`, `same_field_conflict_has_recoverable_outcome`, `derived_event_not_recreated`, `cascade_preserves_unrelated_history`. Assert payload apenas campos legítimos, ausência de write quando no-op, históricos não duplicam, edição concorrente do mesmo campo tem política explícita e recuperação, campos independentes não são sobrescritos. Run `npm run test:unit -- tests/unit/simple-domain-commands.test.js`.
- [ ] Fixar política por domínio no mapa: patches independentes; mesma chave/campo escalar pode seguir ordem de confirmação do Firestore quando semântica permitir, com intenção conflitante recuperável (não mascarar perda); sessões/históricos append-only e ID estável, exclusão versus cliente antigo não pode recriar. Para operação que depende de transação online, desabilitar apenas a ação necessária com explicação/rascunho durável offline ou representação segura; não alegar que transações funcionam offline. Preservar edição offline das jornadas essenciais. Não usar diff de estado global após cada render como novo motor. Encaminhar handlers reais para comandos explícitos em modo simple isolado; preservar todos os modos legados enquanto não houver corte autorizado. Não criar API diferente para fallback manual.
- [ ] GREEN unit; E2E `npm run test:e2e:release -- tests/e2e/simple-domain.spec.js` cobrindo A03/A05–A09: calendário/ciclo, editais/assuntos, revisões/hábitos/pontos fracos/banca, Study Organizer/dashboard/histórico/estatísticas, cronômetro/Pomodoro/sessão. Cada jornada por UI e reload/segundo cliente, comparando conteúdo (não só contagem). Reaproveitar suites existentes e adicionar somente lacunas. Commit `feat(sync): route academic actions through explicit commands`.

## P2 — Produto, fallbacks e prova integrada

### T06 — Reta Final e operações em massa

**Files:** `src/js/views/reta-final-import.js`, `src/js/store/{reta-final-commit,reta-final-draft-store,reta-final-history-store}.js`, `src/js/sync/simple/domain-commands.js`, `src/js/sync/v1-next/reta-final.js` (reuso estreito se necessário); `tests/unit/simple-reta-final.test.js`, `tests/e2e/simple-reta-final.spec.js`, `tests/emulator/simple-reta-final.test.js`.

**Interfaces:** `validatePlanImport(payload,baselineLimit) -> {ok,plan?,reason?}`; `buildPlanCommand({scope,intentId,action:'import'|'delete'|'replace',currentPlan,payload?,projection}) -> Command | domainPublication`; `domainPublication` somente se lote não comportar unidade, contrato com ID estável, manifesto e ativação lógica verificada; sem motor genérico.

- [ ] RED `invalid_replace_keeps_a`, `explicit_delete_then_invalid_import_keeps_deleted`, `limit_rejection_zero_mutations`, `existing_large_plan_not_truncated`, `associated_history_preserved`, `interrupted_publication_not_visible`, `old_a_never_resurrects`, `stable_block_event_ids`. Run `npm run test:unit -- tests/unit/simple-reta-final.test.js`.
- [ ] Validar formato/IDs/referências/limite real e payload antes de mutar; manter distinção entre replace e duas ações independentes. Medir bytes, quantidade de documentos, regras e limites do SDK/Firestore. Se unidade couber, usar writeBatch; se não, reutilizar revisão de domínio estritamente necessária: staging com IDs/hash estáveis, completude, ativação depois de todos os lotes confirmados, recuperação sem revisão parcial. Não trocar ponteiro antes do staging completo; operação offline que requer leitura servidor deve persistir rascunho e expor pendência, sem fingir conclusão nem descartar intenção. Preservar sessões e históricos não sujeitos à exclusão.
- [ ] GREEN unit/Emulator; E2E importar A, sincronizar, excluir A, importar B imediatamente, reload, segundo cliente, comparação por conteúdo/IDs e referências; A→B→C, offline/reconnect e falha no meio. Testar 128, limite real (256 se confirmado), limite+1, existente maior, falhas de lote. Não ampliar limite preventivamente. `npm run test:e2e:release -- tests/e2e/simple-reta-final.spec.js`. Commit `feat(sync): preserve coherent plan import and replacement`.

### T07 — Indicador único desacoplado da UI

**Files:** `src/js/sync/simple/status.js`, `src/js/sync/sync-status-ui.js`, `src/js/app/save-status.js`, `src/js/components.js`, `src/js/app/interaction-state.js`; `tests/unit/simple-status.test.js`, `tests/e2e/simple-ui.spec.js`.

**Interfaces:** `deriveSimpleStatus({completeness,localDurable,pendingWrites,activeWork,blockingError,conflicts,serverConfirmed}) -> {state:'synced'|'syncing'|'local'|'attention',label,detail}`; `renderSyncIndicator(model)` atualiza somente região do indicador, reutilizar handler existente onde adequado.

- [ ] RED `server_confirmed_no_pending_is_synced`, `has_pending_false_cache_only_not_synced`, `unknown_or_storage_failure_not_saved`, `durable_offline_is_local`, `real_active_work_is_syncing`, `rejected_write_is_attention`, `status_only_keeps_content_and_focus`. Assert strings exatas da SPEC e precedência: erro bloqueante -> atenção; atividade real -> sincronizando; confirmado completo -> synced; durável aguardando -> local; caso desconhecido sem prova -> atenção/inicializando com detalhe verdadeiro. Não mostrar quinto estado cotidiano. Run `npm run test:unit -- tests/unit/simple-status.test.js`.
- [ ] Implementar reducer de status com escopo e snapshots iniciais/metadata; evitar alternância visual sem mudança material. Atualizar região pequena e acessível, teclado/foco e texto. Não tratar `hasPendingWrites=false` isoladamente como atualidade. Diagnóstico avançado sanitizado; sem telemetria remota. Preservar formulários, modais, scroll, seleção, cronômetro e conteúdo.
- [ ] GREEN unit; E2E `npm run test:e2e:release -- tests/e2e/simple-ui.spec.js` com sincronização em progresso, offline, rejeição, edição ativa, navegação. Assert zero skeleton/rebuild por status. Commit `feat(ui): isolate four sync states from content`.

### T08 — Botão Sincronizar Firestore e falhas Spark

**Files:** `src/js/sync/simple/status.js`, `src/js/sync/simple/repository.js`, `src/js/sync/manual-sync.js`, `src/js/views/config/sync-center.js`, `src/js/sync/sync-status-ui.js`; `tests/unit/simple-manual-firestore.test.js`, `tests/e2e/simple-quota-manual.spec.js`.

**Interfaces:** `syncFirestoreNow({session,repository,projection,timeoutMs=15000,signal}) -> Promise<{state:'confirmed'|'pending'|'attention',detail:string}>` (15 s é proposta técnica de espera da UI, não timeout da fila). Uma promessa por escopo; clique repetido compartilha a tentativa. Usa `confirmPending` e verificação de escopo relevante.

- [ ] RED `double_click_one_wait`, `offline_keeps_pending`, `timeout_is_pending_not_cancel`, `new_write_after_wait_started_not_confirmed`, `permission_rejection_not_synced`, `uid_change_does_not_leak_ack`, `quota_does_not_create_retry_storm`, `no_full_resend_or_listener_restart`. Assert wait chamado 1 vez, nenhuma nova escrita causada pelo botão, timeout mantém fila, novos writes não marcados confirmados, troca UID ignora resultado, não chamar enable/disableNetwork como rotina. Run `npm run test:unit -- tests/unit/simple-manual-firestore.test.js`.
- [ ] Reusar `waitForPendingWrites` do SDK; sua barreira é referente aos writes pendentes no momento da chamada, não confirma writes futuros e não substitui verificação de rejeições. Conferir estado de servidor/escopo quando necessário, sem refetch global indiscriminado. Timeout/cancelamento limita apenas espera visual; nenhum cancelamento/limpeza de writes. Delegar retry/reconnect ao SDK; preservar proteção Spark sem camada agressiva. Simular `resource-exhausted`/429, auth, permission-denied, network, timeout; não confundir toda limitação com quota diária. Se SDK não permitir recuperação segura de rejeição, preservar intenção via T03. Botão no menu e configurações; texto simples.
- [ ] GREEN unit; E2E `npm run test:e2e:release -- tests/e2e/simple-quota-manual.spec.js` com limitação simulada, 100 intenções sintéticas, reload, alteração local durante limitação, recuperação controlada; medir chamadas efetivas, zero storm gerado pelo app. Nenhum teste de quota em produção. Commit `feat(sync): manual Firestore confirmation without duplicate replication`.

### T09 — Snapshot completo e backup JSON/Drive

**Files:** `src/js/sync/simple/backup.js`, `src/js/store/export-state.js`, `src/js/backup-restore.js`, `src/js/drive-sync.js`, `src/js/views/config/backup-settings.js`; `tests/unit/simple-backup.test.js`, `tests/e2e/simple-backup.spec.js`.

**Interfaces:** `buildBackupEnvelope({projection,recovery,scope,allowPartial=false}) -> Promise<BackupEnvelope>`; `validateBackupEnvelope(envelope) -> {ok,reason?,completeness}`; `previewRestore(envelope,current) -> {changes,conflicts,complete}` (read-only); reusar `createExportableState(sourceState)` e codec/validador existentes; formato antigo permanece importável/exportável.

- [ ] RED `incomplete_cache_refuses_full_backup`, `complete_pending_snapshot_labeled_unconfirmed`, `hash_roundtrip_semantic_equality`, `old_json_import_preserves_ids`, `corrupt_hash_rejected`, `no_credentials_in_export`, `restore_preview_no_mutation`, `drive_is_not_automatic_writer`. Assert backup parcial não substitui válido, hash verificável, tokens ausentes, restore preview zero writes e conflito/pendência preservado. Run `npm run test:unit -- tests/unit/simple-backup.test.js`.
- [ ] Capturar projeção e pendências em fronteira consistente (snapshot imutável/versão da projeção; repetir captura se mudou, sem travar estudo). Validar completude T04, hash semântico, esquema/escopo/data/ID/indicador de pendência. Preservar contrato JSON atual via adapter e envelopes recuperáveis separados quando necessários. Exportação parcial somente rotulada e não restaurável como banco completo sem decisão. Prévia, backup local prévio e confirmação explícita para restore. Drive existente continua manual/backup, nunca terceiro escritor automático.
- [ ] GREEN unit; E2E `npm run test:e2e:release -- tests/e2e/simple-backup.spec.js` export/restore isolado, offline com baseline completa, cache parcial, formato antigo e pendências. Commit `feat(backup): verify complete export and isolated recovery`.

### T10 — Cloudflare como fallback manual independente

**Files:** `src/js/cloud-sync.js`, `scripts/cloudflare-worker.js` (adequação local se necessário), `src/js/sync/manual-sync.js`, `src/js/views/config/sync-center.js`, `src/js/sync/sync-status-ui.js`; `tests/unit/simple-cloudflare.test.js`, `tests/e2e/simple-cloudflare.spec.js` (Worker fake/local), contrato testado em fixture KV com atraso/concorrência.

**Interfaces:** `syncCloudflareNow({scope,projection,recovery,transport,signal}) -> Promise<{state:'verified'|'uploaded_unverified'|'blocked'|'error',backupId?,detail:string}>`; `transport.putSnapshot(envelope)` e `transport.getSnapshot(backupId)` com validação; `previewCloudflareRestore` permanece separado, sem pull automático. Se contrato atual chave única não satisfizer segurança, bloquear upload inseguro, disponibilizar JSON e preparar adequação antes de G4.

- [ ] RED `two_devices_distinct_immutable_backups`, `eventual_read_not_false_success`, `divergent_remote_preserved`, `partial_refused`, `double_click_dedup`, `401_429_no_retry_storm`, `tampered_payload_rejected`, `no_restore_or_firestore_write_on_click`, `no_secret_in_logs`, `same_id_different_hash_rejected`. Simular KV que retorna estado antigo temporariamente e duas escritas concorrentes; ambas cópias preservadas (ou bloqueio seguro), nunca depender de get+put como CAS. Run `npm run test:unit -- tests/unit/simple-cloudflare.test.js`.
- [ ] Auditar `forceCloudflareSync`, `pushToCloudflare`, `pullFromCloudflare`, `mergeFromCloudflare`, creds e URL. Reusar transporte seguro e implementar caminho apenas upload. Separar Worker de backup do hosting. Preferir chave imutável por escopo e ID/hash de conteúdo (p.ex. prefixo de versão e escopo autenticado; verificar comprimento/valor/quotas no plano real); nenhuma chave compartilhada mutável como única cópia válida. Se índice/manifesto auxiliar for necessário, tolerar consistência eventual; seleção para restore por ID e validação, não depender de ponteiro latest como verdade atômica. Preservar chave/backup antigo; não apagar remotamente. Validar autenticação/TLS, token sem bundle/log, namespace correto e acesso de conta. Um token global compartilhado não comprova isolamento multiusuário; se propriedade do backup não puder ser assegurada, bloquear envio e propor adequação sob G4. Respeitar Worker Free/KV limites e rate; sem novos serviços pagos.
- [ ] Diferenciar envio aceito de leitura/verificação ainda pendente, divergência, erro. Não repetir upload automaticamente para compensar latência de KV. Dedupe cliques; não marcar Firestore sincronizado pelo sucesso do backup. Botão "Sincronizar Cloudflare", subtexto "Backup independente" no menu e configurações. Restaurar é caminho separado (T09), com prévia e confirmação, nunca ao clicar em sync.
- [ ] GREEN unit e E2E com Worker isolado, simular 401/429, timeout, concorrência, integridade e restore. `npm run test:e2e:release -- tests/e2e/simple-cloudflare.spec.js`. Commit `feat(backup): manual Cloudflare snapshot without destructive merge`. Nenhum deploy de Worker/Rules neste item.

### T11 — Service Worker, desempenho e prova G2

**Files:** `src/sw.js`, `src/js/sw-register.js`, `src/index.html`, `scripts/bump-cache.mjs`, `playwright.simple-pwa.config.js`, `tests/unit/sw-register.test.js`, `tests/unit/simple-sw-policy.test.js`, `tests/e2e/simple-pwa.spec.js`, suíte E2E de jornadas.

**Interfaces:** `canActivateUpdate({timerActive,dirtyForm,localCommitInProgress,importInProgress,recoverySafe}) -> boolean` (proposta no módulo existente; true só em estado seguro); `assetCachePolicy(url,releaseManifest) -> 'immutable'|'revalidate'|'navigation'|'passthrough'` se necessário para corrigir profiling; não criar engine cache novo.

- [ ] RED `update_defers_while_timer_or_form_or_commit_active`, `controller_change_never_forces_unsafe_reload`, `offline_shell_and_versioned_modules_consistent`, `old_query_suffix_not_assumed_immutable`, `warm_load_no_unnecessary_revalidation_for_proven_immutable`. Run `npm run test:unit -- tests/unit/sw-register.test.js tests/unit/simple-sw-policy.test.js`. Confirmar causa dos engasgos por perfil, separar DevTools update-on-reload e COOP de defeito funcional.
- [ ] Corrigir reload/ativação insegura; adiar até estado seguro, mostrar atualização discreta se necessário. Não cancelar writes duráveis. Validar cache da navegação e offline shell; versionar corretamente bundle e módulos antes de usar cache-first de imutáveis (query antiga `v=8.37` não prova imutabilidade). Reaproveitar precache e reduzir downloads/revalidações somente se profiling/consistência justificarem. Não enfraquecer COOP/CSP por aviso isolado.
- [ ] GREEN unit e PWA config com SW permitido, perfil persistente, instalação cold, abertura warm, offline e update da baseline para build sintética nova sem perder timer/formulário/pendência. Testar duas releases em origem de teste e recurso de versão anterior. `npx playwright test --config playwright.simple-pwa.config.js tests/e2e/simple-pwa.spec.js --workers=1`.
- [ ] Executar prova integrada G2: mesmo fixture/harness para baseline e alvo, A01–A15/A17–A19 aplicáveis; dois contextos, duas abas, emulação Android/tablet, reload e 10 min idle após convergência. Comparar equivalência semântica e consumo/latência/render/bytes. Zero writes redundantes, zero render global por status, nenhum P0/P1. Contar documentos lidos/escritos/excluídos, listeners, reconexões, regras e armazenamento; estimativas vs console claramente separadas. Firestore Standard quotas a reconfirmar: 50k leituras/20k escritas/20k exclusões dia, 1 GiB armazenamento, 10 GiB transferência mensal. Verificar Cloudflare Free (plano, limites, valores e operações por chave). Não prometer economia sem medir. Se comparação falhar, corrigir causa material dirigida ou retornar à arquitetura anterior; não expandir GOAL. Commit `fix(pwa): safe update and validated simplified sync performance` se alteração necessária.

## P3 — Conversão, compatibilidade e autorização (sem mutação real)

### T12 — Conversor determinístico, pendências e rollback

**Files:** `src/js/sync/simple/migration.js`, `scripts/simple-sync-migration.mjs`, leitores `src/js/sync/v1-next/{backup-codec,contracts,local,remote,reta-final}.js`, `scripts/verify-v1-backup.mjs`; `tests/unit/simple-migration.test.js`, `tests/emulator/simple-migration.test.js`.

**Interfaces:** `convertLegacy({scope,localSnapshots,remoteRecords,receipts,conflicts}) -> {records,manifest,decisions,unresolved}`; `verifySemanticEquivalence(source,converted) -> {ok,differences}`; `planRollback({source,target,postCutoverChanges}) -> {mode:'compatible-code'|'reverse-conversion'|'forward-recovery'|'blocked',reason,steps}`. CLI dry-run por padrão: `node scripts/simple-sync-migration.mjs --dry-run --input <fixture-dir> --output <report-dir>`; execução mutável só após T15/gate específico, com parâmetros de escopo, hash e confirmação auditável, sem default de produção. Nunca executar CLI com arquivos privados fora do ambiente autorizado.

- [ ] RED `conversion_preserves_all_business_fields_and_ids`, `conversion_is_deterministic`, `null_archived_plan_not_extra_meta`, `deleted_old_blocks_not_resurrected`, `published_plan_batches_reconstituted`, `ambiguous_ack_never_replayed_blindly`, `unresolved_conflict_kept`, `partial_baseline_blocks_cutover`, `reverse_conversion_preserves_post_cutover_changes`, `rerun_after_interruption_idempotent`. Assert igualdade canônica de registros/campos/relações, não só contagem. Run `npm run test:unit -- tests/unit/simple-migration.test.js`.
- [ ] Reutilizar `convertBackupV12`, `reconstituteBackupV12`, `auditBusinessEquivalence`, leitura de geração, revisões e tombstones; confirmar cobertura do mapa T01 e acrescentar apenas transformação necessária. Classificar cada entidade/pendência em confirmada, não enviada, ACK ambíguo, conflito, exclusão; reconciliar com recibo/estado de servidor quando provado. Não converter ACK ambíguo em nova escrita; manter envelope recuperável, resolução explícita antes de ativação quando material. Todos os dispositivos conhecidos devem entregar pendências ou ser formalmente tratados como fonte a recuperar; se dispositivo inacessível pode conter alterações não inventariadas, bloquear corte até recuperação/estratégia comprovada e autorização específica. Não exigir apagar dados para migrar.
- [ ] Produzir manifesto de fonte/destino por coleção, ID, hash semântico, relação, exclusões/ausências/desconhecido, versão e parâmetros de conversão. Definir unidade de staging, checkpoint retomável, validação completa e ponto de não retorno. CLI dry-run não usa backend de escrita; executar duas vezes sobre mesma fixture e comparar manifesto sem timestamps voláteis. Proteger backup e arquivos privados.
- [ ] Implementar e testar reversão sobre fixtures: versões antigas só podem voltar a escrever se compreenderem dados novos e pendências, com fence invertido seguro e conversão reversa validada. Se isso não for possível, plano de forward recovery: isolar escrita, preservar destino, exportar alterações pós-corte, corrigir release ou converter de modo aprovado. Jamais restaurar backup anterior por cima de alterações novas. Registrar modo, riscos e evidência; sem rollback amplo de commits.
- [ ] GREEN unit/Emulator `npm run test:rules -- tests/emulator/simple-migration.test.js`; fixture sintética com estado 10.21, pendências, conflitos e cliente offline; simular interrupção em cada etapa e validar ausência de mutações fora do destino. Commit `feat(migration): deterministic conversion and recovery proof`.

### T13 — Fence de servidor, regras e atualização de clientes

**Files:** `firestore.rules`, `firestore.indexes.json`, `src/js/sync/simple/session.js`, `src/js/sync/v1-next/bootstrap.js`, `src/js/sw-register.js`; `tests/emulator/simple-rules.test.js`, `tests/e2e/simple-cutover.spec.js`, `tests/e2e/simple-pwa.spec.js`.

**Interfaces:** `classifyAuthority(control,clientVersion,scope) -> 'legacy'|'maintenance'|'simple'|'blocked'`; controle de corte com estados `legacy → maintenance → simple`, transições administrativas e monotônicas para uma geração. `legacy` permite escritor legado autorizado, `maintenance` bloqueia escritas acadêmicas de ambos os clientes (staging somente operador autorizado), `simple` permite apenas escritor alvo no destino ativo. Leitura/recuperação legada restrita ao proprietário conforme Rules; nenhum SDK de cliente pode promover seu próprio modo/geração. O modelo é proposta para Emulator, não contrato já existente em produção.

- [ ] RED `uid_a_cannot_read_or_write_uid_b`, `old_legacy_paths_denied_after_cutover`, `old_sdk_offline_pending_rejected_not_applied`, `client_cannot_change_control`, `maintenance_denies_both_application_writers`, `new_namespace_inactive_denied`, `delete_not_resurrected_by_stale_patch`, `invalid_entity_schema_rejected`, `mixed_batch_with_denied_path_fails_atomically`, `legacy_remains_readable_only_for_recovery`. Testar todos os caminhos reais identificados T01: snapshots/syncMeta/entities/v1SyncControl/v1SyncNamespaces/operations e qualquer outra rota; não apenas geração nova. Run `npm run test:rules -- tests/emulator/simple-rules.test.js`.
- [ ] Implementar candidato de Rules e controle exclusivamente local/Emulator; autorização por UID, escopo/geração ativa, schema e invariantes indispensáveis. Fence server-side em todos os caminhos legados, inclusive credenciais de cliente antigo, snapshots históricos e tokens ainda válidos. Não depender de flag UI, query de versão, atualização SW ou campo de versão que o cliente possa falsificar. Não abrir wildcard permissivo nem enfraquecer regras existentes. Definir acesso administrativo mínimo e autenticado para staging/ativação, sem conta de serviço no frontend; documentar qualquer uso de Admin SDK que contorne Rules e limites de seu acesso. Verificar custo de leituras adicionais e limites de avaliação de Rules; preservar Spark. Se não houver fence seguro, G3 FAIL, G4 não elegível.
- [ ] GREEN Rules e E2E `npm run test:e2e:release -- tests/e2e/simple-cutover.spec.js`: iniciar cliente legado autenticado com dados; desconectar, criar pendência sintética; trocar para maintenance e simple no Emulator, reconectar cliente antigo (incluindo SW/cache antigo com config local de T11). Provar que a escrita antiga não chega ao destino/legado bloqueado e que a intenção local permanece exportável/reconciliável. Simular app novo sem acesso a controle remoto: cache de autoridade não libera writes incompatíveis; permitir uso local/rascunho com indicação verdadeira. Testar sessão cruzada e reload. Reexecutar PWA dirigida. Commit `test(sync): prove server-side single-writer cutover fence`.

### T14 — Revisão final pré-corte, regressão e pedido G4

**Files:** toda alteração T00–T13, matriz A01–A20, relatório de decisão, `ALTERACOES.diff` completo, documentos existentes de arquitetura/sync e `.ai/CURRENT.md`. Nenhuma alteração em produção.

**Interfaces:** produz `CutoverDossier = {sourceSha,targetSha,sourceSchema,targetSchema,backupInventory,conversionManifest,fenceProof,rollbackProof,parity,benchmarks,quotas,review,exactActions,risks,window,abortCriteria}`. G3 só passa se conversão/fence/rollback e paridade comprovados; G4 é decisão humana posterior.

- [ ] Executar regressão no HEAD efetivo: `npm test`, `npm run test:rules` com Emulator isolado, `npm run test:e2e:release`, PWA config específica, `npm run lint`, `npm run bump:check`, `git diff --check`. Registrar erros preexistentes de lint/format sem formatar todo repo; falhas novas materiais bloqueiam. Não reutilizar resultados anteriores como resultados deste HEAD. Conferir matriz A01–A19, A20 em produção ainda NOT_RUN.
- [ ] Revisão independente focada no diff final (Superpowers requesting-code-review): invariantes I1–I8, paridade, rejeição/ACK/reload, backup parcial, concorrência KV, Rules/fence, cliente antigo, reversão pós-corte, SW e consumo. Se subagente indisponível, revisão técnica alternativa registrada e limitação explícita; não alegar independência. Corrigir P0/P1 comprovados com RED/GREEN, retestar impacto e revisar últimas alterações materiais. Encerrar P2 não impeditivos com justificativa; não reabrir arquitetura por preferência.
- [ ] Comparar caminho ativo antes/depois: escritores, listeners, loops, módulos, chamadas remotas, estado próprio. Demonstrar que modo simple efetivamente usa SDK e comandos, não o worker/recibos por baixo. Inventariar legado retido exclusivamente para leitura/recuperação, sem listener/sender ativo. Provar equivalência de dados e capacidade. Medir mesma fixture e mostrar latência/consumo com unidades separadas; não impor meta percentual inventada.
- [ ] Gerar dossiê G4 enxuto: estado real, versões/SHA, backups restauráveis, mapeamento de todos os dispositivos/pendências, snapshots sanitizados quando autorizado, exatas mudanças de Rules e Worker de backup, plano de janela, comandos/identidades/ordem de staging, fence, ativação, teste, critérios de aborto, rollback e ponto de não retorno. Incluir custos e configuração Spark/Free; ação de produção não autorizada se exigir billing ou serviço pago. Indicar o que já está validado e o que não foi.
- [ ] PARADA OBRIGATÓRIA antes da T15. Solicitar autorização específica para o conjunto exato de ações G4 (inclui Rules/infra, staging/migração real, ativação de protocolo, push/deploy conforme necessário). Não usar aprovação da SPEC, do plano ou GOAL como autorização tácita. Se G1/G3 não passar, nem solicitar corte como se estivesse seguro; apresentar bloqueio e preservar a versão anterior. Não executar ações remotas enquanto aguarda. Entregar checkpoint local e continuar somente tarefas independentes que não alterem a autoridade. Não publicar o código experimental como versão ativa.

## P4 — Cutover e homologação (condicional a G4)

### T15 — Transição real controlada (G5)

**Files:** executor usa `scripts/simple-sync-migration.mjs`, Rules/índices e Worker de backup conforme dossiê G4, arquivos de release e registro de estado; não criar outro repositório. Nenhuma ação desta tarefa é autorizada pelo plano sozinho.

**Interfaces:** consome dossiê T14 aprovado com SHA e escopo exatos. Produz `cutoverReceipt` (autoridade, geração, hashes de origem/destino, timestamps de fronteira, SHA remoto/deploy, verificação, rollback elegível). Não incluir conteúdo acadêmico ou segredos nas evidências exportadas.

- [ ] Verificar autorização explícita de G4 e que SHA, projeto, regras e configuração não divergem do dossiê. Confirmar janela, dispositivos, acesso, orçamento gratuito, versão de fallback, backup Git e backups locais/remotos imediatamente anteriores, incluindo alterações surgidas após G1; validar hashes e escopo. Se divergência material ou novo risco, bloquear ação específica e reapresentar gate. Se houver pendências locais de dispositivo inacessível sem estratégia validada, não cortar.
- [ ] Avisar manutenção apenas quando necessário; permitir leitura/rascunho recuperável, sem falsa confirmação. Preservar pendências e impedir novas escritas pelo legado mediante fence autorizado, com estado maintenance e verificação real de proteção; comparar baseline final após fechar escritores. Não descartar operações nem trocar geração para esconder conflitos.
- [ ] Converter/stage em destino inativo sob identidade autorizada; manter origem preservada e não escrever simultaneamente no destino ativo/legado. Limitar volume e uso de cotas, checkpoint de migração idempotente; após cada lote, conferir manifesto, sem exposição de plano parcial. Em falha, pausar/retomar com checkpoint, não restaurar sobre dados mais novos. Antes de ativar, conferir completude e igualdade semântica, registros excluídos, pendências reconciliadas e Rules efetivas. Abortar se hash/IDs/relações divergem, se há escritor antigo ativo, perda de dados, limite de quota, erro de segurança ou falha de rollback previsto.
- [ ] Integrar código validado na main conforme autorização, push normal (sem força), confirmar SHA remoto; preparar/deploy release no Worker existente segundo ordem do dossiê. Versão consistente com convenção real; `npm run bump:check`, HTTP/index/SW/bundle/cache confirmados. Ativar destino e protocolo novo somente na ordem aprovada, evitando janela com clientes autorizados em duas autoridades. Verificar clientes novos/antigos, controle e leitura; se etapa falhar, aplicar apenas rollback seguro previsto/forward recovery aprovado. Não permitir rollback que reative escritor legado incompatível. Registrar todas as fronteiras e evidência; não apagar origem.
- [ ] Confirmar G5: uma única autoridade ativa, registros e referências iguais, dados e intenções preservados, release efetivamente servida, plano de recuperação disponível. Se faltar evidência, estado parcial/bloqueado; não marcar migração como aprovada. Nenhuma exclusão remota de legado autorizada aqui.

### T16 — Homologação real não destrutiva (G6)

**Files:** matriz A01–A20, registros de produção, `.ai/CURRENT.md`, evidências sintéticas já produzidas. Não alterar código sem defeito material comprovado.

**Interfaces:** produz `productionVerification` com versão/commit/ambiente/estado por jornada, comparação semântica e limitações; não exportar payload privado.

- [ ] Confirmar versão real, serviço Worker/Firestore/backup e autoridade do novo protocolo; abrir desktop autenticado, Android/tablet físico quando acessível, verificar primeiro acesso/reload/retorno de offline e consistência de IDs/conteúdo de forma sanitizada (não apenas quantidades). Não apagar/importar/editar dados reais para testes; mutações e restauração são homologadas isoladamente, e mutações normais feitas pelo usuário podem ser observadas com autorização. Não provocar processamento real de backlog apenas para fabricar ociosidade. Nenhuma sessão real disponível = NOT_RUN, não PASS.
- [ ] Conferir os dois botões, sua disponibilidade e comportamento não destrutivo. Testar Firestore em ociosidade apenas se a sessão estiver estabilizada e sem intenção de forçar novas escritas; observar Cloudflare por prévia/configuração/read-only ou evidência de envio real previamente autorizado. Não enviar/sobrescrever backup real só para satisfazer teste sem autorização e proteção. Teste completo de upload/rejeição/restore permanece sintético; distinguir homologação real da simulada.
- [ ] Observar 10 minutos de ociosidade após estabilidade: zero escrita redundante, sem loop, sem reconstrução global por status; distinguir listener normal, precache de assets, requests vs documentos Firestore. Navegar, verificar scroll/foco/modal/timer sem salvar dados de teste; reload só após confirmação de estado seguro. Conferir atualizações de versão sem limpar armazenamento. Consultar Console de uso read-only quando disponível, sem billing. Registrar ambiente, timestamp, SHA, evidência e limites. Se surgir P0/P1 real, conter, preservar, corrigir somente causa comprovada e retestar sob gates; não iniciar outro master.
- [ ] G6 PASS somente quando os ambientes exigidos forem realmente homologados; registrar dispositivo/sessão/backup/console indisponíveis separadamente. Validação externa ausente não impede concluir tarefas técnicas independentes, mas impede classificação de homologação integral. Comparar resultado com SPEC; não confundir testes de viewport com físico.

## P5 — Retirada, integração final e congelamento

### T17 — Legado somente recuperação e higiene Git (G7)

**Files:** pontos de startup e handlers do legado, `src/js/sync/v1-next/`, `src/js/sync/manual-sync.js`, docs de arquitetura e `.ai/CURRENT.md`; `tests/unit/simple-authority.test.js`, `tests/e2e/simple-legacy-retired.spec.js`.

**Interfaces:** `getActiveReplicationPaths(scope) -> string[]` (diagnóstico local/test, sem telemetria); `legacyRecoveryAvailable(scope) -> boolean`; deve existir exatamente um replicador ativo no modo simple, leitores antigos não iniciam writes/listeners/schedulers. Não criar função de diagnóstico se teste de wiring existente comprovar o mesmo.

- [ ] RED `simple_boot_starts_no_legacy_worker`, `legacy_recovery_read_only`, `manual_buttons_do_not_restart_legacy`, `pending_legacy_blocks_removal`, `old_client_remains_fenced`. Run `npm run test:unit -- tests/unit/simple-authority.test.js`.
- [ ] Após G5/G6 aplicáveis e prova de que nenhum dado/pendência depende de escritor antigo, retirar rotas de startup, handlers, primary/shadow e recursos redundantes do uso cotidiano. Preservar leitor/exportador/recuperador de dados legados quando necessário; remover código morto somente se comprovadamente sem dependências e rollback preservado. Se cliente antigo/dispositivo pendente impedir retirada, manter recuperador inativo para escrita e registrar limitação. Não excluir stores/recibos/revisões/tombstones ou namespaces de produção; essa exclusão exige autorização separada e não é necessária para freeze. Não instalar segundo motor de sync.
- [ ] GREEN unit; E2E `npm run test:e2e:release -- tests/e2e/simple-legacy-retired.spec.js`; revisar diff, executar regressão afetada, atualizar documentação concisa. Se houver mudança funcional pós-release, gates de revisão, versionamento, push/deploy e verificação novamente aplicáveis; não criar release só por docs. Commit `refactor(sync): retire redundant active legacy paths safely` quando necessário.
- [ ] Confirmar main/origin/main e HEAD, PRs/branches/worktrees, alterações locais e V2. Integrar somente trabalho validado/autorizado; limpar artefatos comprovadamente descartáveis e worktree temporário somente após preservar trabalho exclusivo; não apagar branches da V2 ou de documentação nem fechar PR exclusivo. Não criar Actions, novos pipelines ou PRs sem exigência. Arquivos de backup privados ficam fora do Git.

### T18 — Evidências finais, classificação e freeze

**Files:** atualizar `.ai/CURRENT.md` ou registro vigente, relatório/matriz existentes, arquivo `ESTUDO-ORGANIZADO-V1-SYNC-SIMPLIFICATION-FINAL.zip` fora do Git. Não multiplicar documentação.

**Interfaces:** produz relatório final, matriz de aceite por SHA/ambiente, ZIP e SHA-256 externo, estado `DEVELOPMENT_FREEZE = ACTIVE` quando gates técnicos aplicáveis aprovados. Se houver impedimento material, registrar item/risco/ação e não inventar freeze bem-sucedido.

- [ ] Executar/verificar regressão final no HEAD efetivamente integrado (ou reaproveitar resultados do mesmo SHA com evidência); registrar suite, comando, ambiente, resultado/skipped. Conferir review posterior às últimas alterações materiais e ausência de P0/P1 na release. Verificar G0–G7 e A01–A20 individualmente. Não confundir G4 não concedido com corte realizado. Atualizar estado real, versão, deployment, SHA remoto, limitações, rollback e proteção dos dados.
- [ ] Montar ZIP de revisão com SPEC/plano/decisões, mapa legado→alvo e paridade, diff completo da baseline ao HEAD final, resultados RED/GREEN/Emulator/E2E, benchmark equivalente, Rules e fence, conversão e rollback, revisão, evidências de publicação/homologação, inventário Git, limitações e `SHA256SUMS.txt`. Proteger dados pessoais; sem tokens, backups acadêmicos privados, logs identificáveis ou caches. Testar CRC (`python -m zipfile -t <zip>` ou equivalente), hashes internos e tamanho; calcular SHA-256 externo (`Get-FileHash -Algorithm SHA256 <zip>`). Não colocar o hash externo do próprio ZIP dentro dele. Entregar links/caminho e quantidade real de membros.
- [ ] Encerrar conforme classificação da SPEC: `V1_SIMPLIFIED_SYNC_RELEASED_FREEZE_ACTIVE` só após gates aplicáveis e homologação real; `V1_SIMPLIFIED_SYNC_TECHNICALLY_VERIFIED_EXTERNAL_VALIDATION_PENDING` quando validação externa faltar, explicitando publicação/integração; `V1_SIMPLIFICATION_CUTOVER_BLOCKED_WITH_EVIDENCE` se gate/compatibilidade/segurança impedir corte; `V1_SIMPLIFICATION_PARTIAL_WITH_EVIDENCE` se faltar requisito essencial. Não chamar prova local de release. Congelar desenvolvimento quando requisitos técnicos atendidos; recomendar sete dias de uso cotidiano, sem testes de estresse, novas features ou GOALs automáticos. Reabrir apenas por P0/P1, risco de segurança, falha concreta de uso ou consumo comprovadamente excessivo.

---

## 4. Rastreabilidade da SPEC (matriz de cobertura do plano)

A matriz abaixo demonstra cobertura planejada, não resultados de execução. Todos os itens permanecem NOT_RUN até evidência associada a SHA/ambiente. T14 consolida prova isolada; T16 registra verificações reais não destrutivas.

| ID | Tarefas proprietárias | Evidência de aceite esperada |
|---|---|---|
| A01 | T02, T04, T13, T16 | Primeiro acesso, cache frio e troca UID sem vazio falso ou vazamento. |
| A02 | T02, T03, T04, T11 | Dados carregados disponíveis, fechamento/reabertura de perfil persistente e cache frio desconhecido. |
| A03 | T03–T05 | CRUD por UI, ACK/delta segundo cliente, no-op, ID estável, sem eco. |
| A04 | T06, T12 | A→delete→B, reload e segundo cliente, histórico/associações, invalid/limite sem mutação. |
| A05 | T05 | Calendário e ciclo, recorrência, referências e exclusões. |
| A06 | T05, T07, T11 | Timer/Pomodoro, sessão única, sem reset/reload inseguro. |
| A07 | T05 | Importação/edição de edital, verticalizado, anteriores, progresso e cascatas. |
| A08 | T05 | Revisões, hábitos, pontos fracos e banca; regras de domínio preservadas. |
| A09 | T04, T05, T07, T11 | Página inicial/organizer/dashboard/estatísticas, conteúdo equivalente e UI estável. |
| A10 | T02, T04, T13, T16 | Multiaba, dois clientes, terceiro quando acessível; nenhuma duplicação. |
| A11 | T03, T05, T06, T13 | Campos independentes, mesmo campo, delete vs stale update, sem perda silenciosa. |
| A12 | T02, T03, T08 | Quota, rede, permissão, ACK ambíguo, reload e recuperação de intenção. |
| A13 | T08 | Botão Firestore, cliques/timeout/offline, novas escritas e confirmação verdadeira. |
| A14 | T09, T10 | Cloudflare, parcial, pendente, concorrência, integridade, 401/429; sem pull automático. |
| A15 | T09, T12 | JSON/Drive e round-trip, restore isolado, backup anterior preservado. |
| A16 | T12–T15 | Manifestos equivalentes, fence, migração retomável, rollback com writes pós-corte. |
| A17 | T07, T11 | PWA com SW real permitido, coerência de módulos, performance, formulário/timer. |
| A18 | T01, T08, T11, T16 | Idle 10 min, consumo, baseline comparável, ausência de redundância. |
| A19 | T02, T03, T09, T10, T13 | Rules adversariais, UID, cache, credenciais, backups. |
| A20 | T14–T18 | Main/deploy, V2, homologação real e freeze. |

| Decisão | Tarefas | Resultado planejado |
|---|---|---|
| D01 | T02–T06, T08 | SDK nativo como caminho normal e Firestore autoridade canônica. |
| D02 | T09–T10 | Cloudflare manual/independente, sem promoção a primário. |
| D03 | T07 | Quatro estados e status isolado. |
| D04 | T08, T10 | Dois controles com feedback verdadeiro. |
| D05 | T01, T03–T05, T13, T17 | Redução estrutural e um único replicador ativo. |
| D06 | T00, T08, T10, T11, T14–T16 | Spark/Free, quota e consumo. |
| D07 | T00, T12–T16 | Preservação, conversão, fence, gate humano, rollback. |
| D08 | T01, T04, T05, T07, T11 | Deltas e performance inspiradas no MyBacklogV2. |
| D09 | T01, T05, T06, T09, T14, T16 | Paridade completa sem reduzir capacidade. |
| D10 | T00, T14, T17 | V2 intocada. |
| D11 | T09, T12 | JSON verificável e restore isolado. |
| D12 | T16–T18 | Freeze, sem desenvolvimento automático adicional. |

### Gates e autoridade

| Gate | Condição de aprovação | Ação permitida após gate |
|---|---|---|
| G0 | SPEC aprovada; plano e GOAL ainda exigem aprovação | Elaborar plano; depois do GOAL autorizado, execução local/sintética. |
| G1 | Backup e inventário completos, recuperação verificada | Trabalhos isolados; sem migração real. |
| G2 | Prova isolada integrada, equivalência, offline, consumo, backup | Conversão/compatibilidade em Emulator. |
| G3 | Conversão, compatibilidade, fence, rollback, testes/revisão | Apresentar dossiê de corte, sem executar. |
| G4 | Autorização humana específica para ações e riscos do dossiê | Executar somente ações aprovadas de T15. |
| G5 | Cutover seguro e versão/autoridade efetivas comprovadas | Homologação não destrutiva. |
| G6 | Homologação real conforme SPEC, limitações explicitadas | Retirada segura de caminhos ativos; ausência externa não é PASS. |
| G7 | Legado inativo, pendências preservadas, integração/rollback/ZIP | Congelamento. Exclusão remota de dados antigos exige autorização separada. |

## 5. Self-review do Writing Plans

- Cobertura: SPEC §§1–3 em objetivo/restrições/T00–T01; §4 em T02–T06 e T13; §5 em T07–T10; §6 em T12–T17; §7 em T08/T10/T11/T16; §8 em A01–A20; §9 em T14–T18; §10 contratos e escolhas técnicas propostas, §11 fontes, §12 gate de aprovação. D01–D12 e G0–G7 mapeados.
- Interfaces: `Scope`, `Record`, `Command`, `Delta`, `WriteResult`, `Completeness`, `BackupEnvelope` definidos antes das tarefas; repositório/projeção/recuperação consumidos pelos comandos e botões; conversor/fence consumidos pelo dossiê e cutover. Nomes de módulos novos são propostas, não existência verificada. Handlers e schema reais fechados por inventário T01 antes da implementação; qualquer desvio material retorna ao gate.
- Review Focus: as cinco classes têm testes RED específicos. Testes de PWA não usam a config padrão que bloqueia SW. Teste offline de reload exige perfil persistente; estado otimista não prova persistência; `waitForPendingWrites` não prova writes futuros; KV preflight não equivale a CAS; flag cliente não equivale a fence.
- Proporcionalidade: seis fases/19 tarefas com entregas testáveis, sem código de implementação, sem dependência nova obrigatória e sem auditoria paralela da V2. Não ampliar limite/otimizar por hipótese. Reaproveitar testes/evidências válidos, executar regressão no marco e reteste dirigido a cada mudança.
- Limitações: leitura estática da main e da SPEC exata; não executei SDK, Emulator, testes, profiling ou acesso ao Firebase Console/Worker de backup. Não confirmei workspace local, devices, credenciais, quotas efetivas ou esquema completo campo a campo. T00–T01 tratam esses pontos. Nenhum subagente independente disponível nesta sessão; esta é a autoconsistência do plano exigida pelo Writing Plans, não revisão independente. Nenhuma modificação de repositório/produção.
- Decisões complementares propostas (para revisão do plano): namespaces e controle candidatos, separação de módulos/assinaturas, espera visual de 15 s, recuperação mínima de intenção sem replay automático, backups imutáveis e fase maintenance com fence server-side. Não alteram D01–D12 nem dispensam G4. A eventual necessidade de adequação de Rules/Worker foi explicitamente separada da implementação local.

## 6. Referências e handoff

- SPEC v1.0 aprovada, arquivo original preservado; decisões D01–D12.
- V1 baseline: https://github.com/matheussilva421/estudo-organizado/tree/0b50d74bc1bb3eade28019d3d78d8cc447f7de7a
- MyBacklogV2 (somente leitura): https://github.com/matheussilva421/MyBacklogV2
- Firebase: https://firebase.google.com/docs/firestore/manage-data/enable-offline ; https://firebase.google.com/docs/firestore/query-data/listen ; https://firebase.google.com/docs/reference/js/firestore ; https://firebase.google.com/docs/reference/js/firestore.snapshotmetadata ; https://firebase.google.com/docs/firestore/manage-data/transactions ; https://firebase.google.com/docs/firestore/quotas ; https://firebase.google.com/docs/firestore/pricing
- Cloudflare: https://developers.cloudflare.com/kv/api/write-key-value-pairs/ ; https://developers.cloudflare.com/kv/concepts/how-kv-works/ ; https://developers.cloudflare.com/kv/platform/limits/ ; https://developers.cloudflare.com/kv/platform/pricing/

Próxima etapa: aprovação expressa deste Writing Plans v1.0; após aprovação, elaborar GOAL autônomo para o Codex, com execução local/sintética P0–P3 e parada obrigatória em G4 antes de qualquer migração/alteração de Rules/infraestrutura ou ativação remota. Recomenda-se execução por coordenador no Codex, subagentes delimitados para implementação/revisão quando disponíveis, sem alterações paralelas em mesmos arquivos; revisão independente concentrada nas fronteiras críticas. Não iniciar implementação na conversa de aprovação do plano. A aprovação do plano não autoriza a migração real.
