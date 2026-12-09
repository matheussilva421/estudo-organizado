# [SUPERSEDIDO] Dossiê G4 — Estudo Organizado V1: Simplificação da Sincronização

> Documento histórico do estado bloqueado em 08/12/2026. Use `2026-12-09-v1-sync-g4-cutover-dossier.md` para a evidência vigente.

**Data:** 08/12/2026

**Candidato:** `db7c99c9e52bc9ed2b8b638a89af942b9f8f200a`

**Classificação:** `V1_SIMPLIFICATION_CUTOVER_BLOCKED_WITH_EVIDENCE`

**Decisão neste estado:** **NO-GO para cutover. G4 não solicitado.**

## 1. Decisão e escopo

T00–T14 foram executadas no worktree isolado `v1-sync-simplification`. O candidato contém a simplificação local, mas não foi enviado nem ativado. A produção continua em 10.21 e as Rules, o Worker de backup, os dados e o Firebase/Cloudflare reais não foram alterados.

Este documento é um pedido de **evidência e bloqueio**, não de autorização. G1 de dados/dispositivos não foi restaurado e G3 não passou: as Rules candidatas não validam o domínio por coleção e o modo simple não está ligado ao bootstrap, à sincronização automática e aos botões reais. A revisão independente emitiu `CHANGES_REQUIRED`. Portanto, o corte não pode ser autorizado como seguro.

T15–T18 não foram iniciadas. A V2 e o checkout principal permaneceram intocados.

## 2. Identidade do candidato

| Campo | Valor |
|---|---|
| Repositório | `https://github.com/matheussilva421/estudo-organizado` |
| Baseline `origin/main` | `0b50d74bc1bb3eade28019d3d78d8cc447f7de7a` (10.21) |
| Branch local | `codex/v1-sync-simplification`, sem push |
| SHA candidato | `db7c99c9e52bc9ed2b8b638a89af942b9f8f200a` |
| Commit de T13 | `1473b73968a83fb33ec685ea9a400bb9f754117e` |
| Versão do candidato | `10.68` |
| Schema de negócio de origem | V1 schema `12`; Reta Final schema `2` |
| Schema alvo candidato | controle `v1SimpleControl` schema `1`; namespace `v1SimpleNamespaces/{generation}` |
| Produção observada | `origin/main` acima; `sw.js` público em `10.21` |
| V2 remota | `7319faea783d3dab3120ce6cb6a56ce5faae8a8d`, preservada |

Identidades de infraestrutura:

- Firebase público: projeto `app-de-estudos-14564`. Plano Spark, billing e quotas efetivas: **NOT_RUN**; nenhuma evidência de billing foi encontrada ou alterada.
- Worker de hosting: `estudo-organizado`, entrada `worker/index.js`, assets `src` com binding `ASSETS`. O Worker serve o app e o proxy de Auth; não é o backend de backup.
- Backup independente: `scripts/cloudflare-worker.js`, binding declarado `ESTUDO_KV`, chave mutável `estudo_estado_v1`. Identidade implantada e quotas Free: **NOT_RUN**.

## 3. Gates

| Gate | Estado | Evidência |
|---|---|---|
| G0 | PASS | SPEC, plano e GOAL aprovados; hashes do pacote validados no preflight. |
| G1 | BLOCKED | Backup Git restaurável existe, mas não há export acadêmico, UID/geração, inventário de dispositivos/pendências nem console autenticado. |
| G2 | NOT PASS | Testes locais e unitários PASS; Emulator, Chromium/PWA, dois clientes, benchmark de 10 min e medição de consumo **NOT_RUN**. |
| G3 | BLOCKED | Conversão/rollback sintéticos PASS; Rules sem validação de domínio, integração de autoridade não demonstrada e Emulator indisponível. |
| G4 | NÃO SOLICITADO | Este dossiê não pode ser usado para autorizar corte. |
| G5–G7 | NÃO INICIADOS | Dependem de G4 e execução real posterior. |

## 4. Backups e inventário de dados

O backup de código do T00 está em `.goal-work/private-backups/20261207-141818/`:

- Bundle Git completo verificado: SHA-256 `DFE2E44FE9DBE5E3ABA8CDD6A1CA17FBDE4DA1EC95A448DB705F162F6C5B2D42`.
- Patch da árvore rastreada: SHA-256 `477E9E4352305B9BE74CACABAE2DBAE6268E6941F4B6F80A42231CD970573D41`.
- Arquivos não rastreados: SHA-256 `C0C0CE019D19D77572B120E3C9182C19C3E16D3F649BEEC11BB056681CE09215`.
- Restauração isolada do bundle/patch: **42/42 arquivos**, com normalização de CRLF.

Esse conjunto protege código e estado Git; **não é backup acadêmico** e fica fora do ZIP de revisão. Não há UID real, inventário de tombstones/recibos/outbox, export por dispositivo ou baseline do Firestore para demonstrar que uma migração preservaria os dados. `adb` não está instalado e nenhum dispositivo físico foi enumerado. Esses dados pessoais não foram procurados, exportados ou incluídos neste relatório.

## 5. Modelo, conversão e rollback

O alvo candidato materializa sete tipos de domínio como documentos em `users/{uid}/v1SimpleNamespaces/{generation}/{kind}/{docId}`: `editais`, `disciplinas`, `eventos`, `habitos`, `retaFinalBlocos`, `meta` e `tombstones`. `publicationStaging` é privado à publicação da Reta Final. O codec preserva IDs, topologia, campos independentes, slots nulos, revisões, eventos, hábitos, tombstones e plano ativo; campos operacionais/credenciais não entram no backup portátil.

O conversor `src/js/sync/simple/migration.js` produz manifesto determinístico com schema, digests SHA-256 por registro/coleção, contagens, IDs excluídos, planos, revisão, completude e hash global. A CLI `scripts/simple-sync-migration.mjs` é dry-run por padrão; `--execute` não escreve no backend real.

Comportamento de segurança já testado localmente:

- múltiplos snapshots ambíguos bloqueiam o corte e preservam as fontes;
- recibos não confirmados/ACK ambíguo e conflitos não resolvidos bloqueiam o corte;
- tombstones impedem ressurreição de blocos;
- rollback reverso exige equivalência semântica e hashes consistentes quando não há alterações pós-corte;
- havendo alterações pós-corte, o plano é forward recovery, nunca restauração antiga sobre dados novos.

Validação executada: `tests/unit/simple-migration.test.js` **12/12 PASS**. Emulator e migração real: **NOT_RUN**. Não existe manifesto de dados reais neste dossiê; inventá-lo seria inseguro.

## 6. Caminho ativo e caminho simplificado

| Aspecto | Produção atual (10.21) | Candidato simple (não ativado) |
|---|---|---|
| Autoridade | `v1-next/worker.js` e caminhos legados | SDK Firestore; `users/{uid}/v1SimpleNamespaces/{generation}` |
| Escrita | Worker/outbox/recibos próprios e rotas legadas | Comandos explícitos em `simple/repository.js`; patch por campo, batch e ID de intenção |
| Listener | Polling/listeners legados | `onSnapshot` incremental em `simple/projection.js` |
| Cache | IndexedDB próprio + estado legado | `persistentLocalCache`/`persistentMultipleTabManager` do singleton Firebase |
| Botão Firestore | Caminhos legados | Adapter manual opt-in sobre `waitForPendingWrites` |
| Botão Cloudflare | Worker de chave mutável | Adapter que recusa transporte sem `immutableSnapshots` |
| Bootstrap | Ativo | Ausente; `mode: simple` só é permitido em harness sintético |

Os módulos `src/js/sync/simple/*` usam o SDK e não importam o worker, outbox ou coordinator legados. Os testes unitários comprovam os componentes isolados. Isso **não** prova a jornada ativa: `classifyAuthority` não controla o bootstrap, e os adaptadores de botão só são instalados externamente (`manual-sync.js`). O app continua iniciando o caminho legado.

A comparação de latência, bytes, documentos, renders, long tasks e consumo de 10 minutos com a mesma fixture não foi executada. Sem Emulator/Chromium e backend controlado, não há base para alegar ganho percentual ou consumo seguro.

## 7. Rules e fence candidatos

O diff candidato de `firestore.rules` adiciona:

- controle por UID em `users/{uid}/v1SimpleControl/current`, schema 1, geração fixa e transições `legacy → maintenance → simple`;
- claim `admin` para provisionar o controle;
- bloqueio de escritas legadas quando o controle não está ausente ou em `legacy`;
- namespace `v1SimpleNamespaces/{generation}` somente na geração ativa em `simple`;
- validação estrutural específica para documentos de `publicationStaging`.

O fence reduz a chance de dois escritores durante `maintenance`, mas **não está pronto para deploy**:

1. as coleções acadêmicas aceitam qualquer mapa (`firestore.rules`, bloco do wildcard de domínio); não há validação por tipo/campo;
2. a claim administrativa não possui fluxo de provisionamento testado;
3. o cliente não lê o controle e não bloqueia a UI nem os adaptadores com a autoridade efetiva;
4. `v1SimpleControl` não foi publicado; as Rules do Emulator não foram compiladas.

Nenhuma Rule remota foi publicada e nenhum namespace real foi criado.

## 8. Cloudflare de backup

O Worker de backup atual continua com uma única chave mutável e `get` seguido de `put`, sem prova de compare-and-swap. O caminho simple deliberadamente retorna `blocked` quando `transport.capabilities.immutableSnapshots !== true`; portanto o botão manual usa o fluxo legado se o adapter não for instalado e não oferece backup simples funcional com o Worker atual.

Não houve alteração nem deploy do Worker, KV ou token. Antes de qualquer uso do botão no novo protocolo será necessário um Worker candidato que:

- grave snapshots imutáveis/versionados por ID e mantenha a cópia anterior;
- valide escopo, hash, manifesto e completude no servidor;
- diferencie envio aceito de leitura verificada;
- trate 401/429 e concorrência sem alegar CAS inexistente;
- seja homologado em Free, sem pull, merge ou restauração automáticos.

## 9. Regressão e evidência local

Ambiente medido: Windows, Node `v26.13.0`, npm `12.2.2`, Vitest `3.2.7`, Playwright `1.65.1`. Firebase CLI não estava disponível no PATH; Java, Emulator na porta 8085, Chromium local e `adb` não estavam disponíveis.

| Verificação | Resultado | Log |
|---|---|---|
| Suíte unitária/integrada local | **PASS — 206 arquivos, 3.453 testes** | `.goal-work/evidence/t14-npm-test-10.68.log` |
| ESLint | **PASS em erros — 0 erros, 3.129 avisos** | `.goal-work/evidence/t14-lint-full.log` |
| `bump:check` | **PASS** | `.goal-work/evidence/t14-bump-check-final.log` |
| `build:firebase` | **PASS**; bundle inalterado | `.goal-work/evidence/t14-build-firebase.log` |
| `git diff --check` | **PASS** | `.goal-work/evidence/t14-git-diff-check.log` |
| Rules/Emulator | **NOT_RUN**; conexão 127.0.0.1:8085 recusada | `.goal-work/evidence/t14-test-rules.log` |
| E2E release | **NOT_RUN**; Chromium ausente e execução instável no teardown | `.goal-work/evidence/t14-e2e-release.log` |
| PWA | **NOT_RUN**; Chromium ausente; nenhum veredito emitido | `.goal-work/evidence/t14-pwa.log` |
| PWA/desktop/Android físico | **NOT_RUN** | Sem browser persistente, `adb` ou dispositivo |
| Benchmark/quotas | **NOT_RUN** | Sem Emulator/Chromium/console |

Correções T14 com RED/GREEN:

- duas falhas de contratos de ações: corrigidas; arquivo focado **25/25 PASS**;
- duas falhas de pureza em Reta Final: corrigidas com `reta-final-id.js`; contrato de ciclos **33/33 PASS**;
- oito erros de lint: corrigidos sem reformatar o repositório;
- versão 10.67→10.68 e precache do novo módulo: FAIL→PASS no `bump:check`.

O aviso adicional de `prefer-const` para `reg` foi mantido como não impeditivo: a variável precisa existir antes do registro assíncrono para callbacks de `controllerchange`; nenhuma mudança de comportamento foi feita apenas para silenciar o aviso.

## 10. Matriz A01–A20

A matriz detalhada está em [MAPA-ENTIDADES-E-ROTAS.md](./MAPA-ENTIDADES-E-ROTAS.md), seção “Fechamento T14”. Resumo:

- **A01–A19:** `NOT_RUN` como aceite de jornada. Há testes unitários de componentes, mas não há Emulator, Chromium, perfil persistente, dois clientes ou dispositivo para homologar.
- **A20:** `BLOCKED / NOT_RUN`. Produção não foi tocada; faltam dados, dispositivos, console e G4.

Nenhum teste local foi promovido a PASS de jornada.

## 11. Revisão independente

Veredito: **`CHANGES_REQUIRED` para cutover**. Relatório preservado em `.superpowers/sdd/2026-12-07-v1-sync-simplification/T14-independent-review.md`.

- **P1:** Rules do namespace não validam o esquema dos documentos de domínio.
- **P1:** integração real de `classifyAuthority`, bootstrap, sync automática e botões não está demonstrada.
- **P2:** `estudo:sw-update-statechange` não tem emissor interno; outros eventos também disparam reavaliação e não há prova de regressão funcional.
- O revisor confirmou as correções T14: `reg`/guard, comentários de catch, `globalThis` e identidade determinística injetada.
- Testes focados do revisor: 220 PASS; suíte completa, E2E, Emulator e dispositivo por ele: NOT_RUN.

Os dois P1 são os bloqueios de G3 e não foram mascarados como resolvidos. O P2 é aceito e documentado por não ter impacto funcional comprovado.

## 12. Riscos e ações necessárias antes de um novo pedido de G4

Um novo dossiê só pode ser preparado depois de concluir, com evidência:

1. restaurar G1: export acadêmico completo, UID/geração, dispositivos/pendências, tombstones, recibos, conflitos e backup acadêmico verificável;
2. validar o esquema de cada coleção nas Rules e executar a matriz adversarial no Emulator;
3. integrar o controle de autoridade ao bootstrap, desligar o escritor legado em `maintenance` e provar que sync automática e ambos os botões usam o caminho escolhido;
4. implementar e homologar o Worker de backup imutável em ambiente sintético, sem produção;
5. executar offline/reload, dois clientes, PWA de duas releases, benchmark de 10 min, quotas e estabilidade visual em Chromium/Emulator;
6. revisar o novo SHA material e regenerar este dossiê.

Não há autorização para essas ações e nenhuma delas foi iniciada.

## 13. Plano condicional de janela, fence e rollback

Se e somente se um futuro G4 específico aprovar comandos, alvos, UID, janela e riscos, a ordem seria:

1. capturar export completo e cópia de recuperação; verificar contagens, hash e restauração em ambiente isolado;
2. publicar Rules/Worker somente após Emulator/staging e provisionar o controle no estado `legacy`;
3. executar conversão dry-run, preparar o staging, verificar manifesto e equivalência semântica;
4. entrar em `maintenance`: desligar escritores novos, aguardar a fila conhecida sem inventar drain infinito e confirmar pendências;
5. movimentar o controle para `simple`, ativar o cliente novo e testar leitura/escrita/cache offline;
6. promover somente após verificação; manter legado em recuperação sem listener/sender ativo;
7. observar erros, pendências, conflitos, quotas e aceleração de escritas antes de encerrar a janela.

Critérios de aborto: divergência de hash/ID/topologia, perda ou duplicação de pendência, escrita de cliente antigo após `maintenance`, Rules recusando operação essencial, controle ausente/ilegível, autenticação de conta divergente, falha de backup verificado, erro de persistência local ou dois escritores simultâneos. Abortar mantém o produto na versão anterior; não se restaura snapshot antigo sobre dados novos.

Rollback: antes de qualquer escrita nova, reverse conversion pode ser considerada somente após revalidar hashes e equivalência. Depois de qualquer escrita nova, usar forward recovery para preservar essas alterações. O ponto de não retorno é a primeira escrita confirmada no namespace simple; a partir dele, rollback destrutivo é proibido.

## 14. Custos e planos gratuitos

O candidato não cria billing, Blaze, PITR, TTL pago, backup gerenciado pago ou serviço adicional. A conformidade de preço depende de permanecer em Spark/Free, mas plano e quotas do console não puderam ser verificados. Rules com `get` de controle em cada escrita podem aumentar leituras; o benchmark e a medição de quota ficaram NOT_RUN. Cloudflare KV atual é `get+put`, sem CAS; nenhuma nova cobrança ou recurso pago foi habilitado.

## 15. Pacote de evidências e limitações

O ZIP `ESTUDO-ORGANIZADO-V1-SYNC-SIMPLIFICATION-G4-REVIEW.zip` inclui documentos aprovados, este dossiê, mapa, diffs, relatórios T01–T14, revisão independente, logs de teste, estado Git e `SHA256SUMS.txt`. Backups privados, caches, `node_modules`, dados acadêmicos, UIDs e credenciais ficam fora. O ZIP não substitui backup nem prova de produção.

Limitações materiais: dados reais/dispositivos completamente desconhecidos; Rules e fence não executados; integração simple ausente; Worker imutável inexistente; navegador, PWA, offline e benchmark não executados; nenhuma ação remota autorizada.

## 16. Encerramento

**Resultado:** T14 executada e evidência consolidada, com correções locais PASS. **G3 não aprovado. G4 não solicitado. Produção preservada em 10.21. T15–T18 não iniciadas.**
