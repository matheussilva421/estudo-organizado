# T01 — Relatório de execução

**Status:** DONE_WITH_CONCERNS
**Task:** mapa de paridade, harness seguro e benchmark de referência
**Worktree:** `C:\Projetos\estudo-organizado\.worktrees\v1-sync-simplification`
**Branch/base:** `codex/v1-sync-simplification`, base `be3b2e3f` (`docs(sync): preserve approved simplification baseline`)
**Escopo de segurança:** nenhum backend real, conta particular, Rules remotas, Cloudflare/Worker real, push ou deploy foi acessado.

## Entregas

- `docs/superpowers/reports/MAPA-ENTIDADES-E-ROTAS.md`: inventário schema 12, coleções e campos de domínio conhecidos, identidades e relações, handlers e semântica de exclusão, configurações operacionais, formatos JSON/Reta Final, classificação do legado e matriz A01–A20.
- `tests/e2e/simple-harness.js`: guard `assertIsolatedEnvironment`, bloqueio de requests HTTP(S) não-loopback no Playwright, uso do bridge/harness T11, UIDs sintéticos, fixtures de catálogo/sessões/histórico/legado/tombstones/conflito/pendência e estados A/B de 128 blocos e capacidade 256; `canonicalBusinessState(snapshot)` ordena os registros do codec por tipo e ID.
- `tests/unit/simple-harness-guard.test.js`: rejeição de projeto/host real, aceitação de projeto demo com hosts loopback e rejeição de URL externa de backup.
- `tests/e2e/v1-next-t11-harness.js`: `createV1T11Harness` agora recebe o host Firestore explicitamente, respeitando a configuração validada pelo harness simples.
- Este relatório em `.superpowers/sdd/2026-12-07-v1-sync-simplification/task-T01-report.md`.

## RED/GREEN do guard

**RED:** `npm run test:unit -- tests/unit/simple-harness-guard.test.js` foi executado antes da implementação. A primeira tentativa indicou módulo inexistente; a especificação do teste foi ajustada para que Vitest executasse as três asserções e falhasse pelo export ausente: `expected undefined to be type of 'function'` (3 testes falharam, comportamento ausente).

**GREEN:** após implementar o guard, o mesmo comando passou com **3 testes aprovados**. Repetição final após mapa/relatório: **3 testes aprovados, 1 arquivo aprovado**, duração reportada de 3,40 s; saída incluiu aviso padrão de `localStorage` experimental do Node e aviso de atualização npm, sem falha de teste.

## Benchmark e caracterização

- A capacidade real de importação está caracterizada no teste existente `tests/unit/reta-final-portable.test.js`: 256 blocos aceitos; 257 rejeitados. O harness prepara estado A (128), estado B (128) e caso de capacidade (256).
- Existe `tests/emulator/v1-next-benchmark.test.js`, fixture sintética histórica de 238 documentos/90 eventos/140 blocos e métricas no limite de chamadas SDK. Não foi executado neste T01 e não é apresentado como baseline atual nem como custo faturável.
- O benchmark comparável solicitado — abertura fria/quente, CRUD, importação A, exclusão A, importação B, reload offline, dois clientes, idle de 10 minutos, leituras/escritas/documentos/bytes/latência/long tasks/renderizações e perfis Chromium com/sem SW — permanece **NOT_RUN**. O probe local encontrou o JAR Firestore Emulator, mas não encontrou Java, pacote executável Firebase Rules Testing nem cache Chromium/Playwright. Nenhuma instalação/download foi iniciado. A matriz deixa A01–A20 como NOT_RUN, com A20 também bloqueado pela indisponibilidade externa/dispositivos reportada em T00.

## Comandos e resultados

| Comando | Resultado |
|---|---|
| `git status --short --branch` no worktree | `codex/v1-sync-simplification...origin/main [ahead 1]`; checkout limpo antes das alterações T01. |
| `npm run test:unit -- tests/unit/simple-harness-guard.test.js` (RED corrigido) | 3 falhas de asserção: export do guard ausente. |
| `npm run test:unit -- tests/unit/simple-harness-guard.test.js` (GREEN final) | PASS, 3/3 testes. |
| `git diff --check` | Executado antes do commit; PASS, sem erro de whitespace. |
| `git diff --cached --check` | Executado após staging; PASS, sem erro de whitespace. |
| Testes Emulator/Chromium e idle 10 min | NOT_RUN pelos componentes locais indisponíveis descritos acima. |

## Auto-revisão e limites

- Mudanças limitadas ao harness de teste T11, harness/guard novos, mapa e relatório; sem dependência nova ou alteração de app/produção.
- O guard falha fechado para projeto que não começa por `demo-`, Auth/Firestore não loopback, e backup externo. O roteador aborta destinos HTTP(S) não-loopback. O harness foi revisado estaticamente; integração Playwright/Emulator não foi exercitada.
- Fixtures de conflito e operação pendente são disponibilizadas para cenários sintéticos; não alego que foram gravadas em uma sessão real de IndexedDB nem que demonstraram resolução.
- A matriz é ownership/planejamento de aceite, não resultado de teste. Em particular, listener, cache offline, transição SW, métricas e homologação física seguem sem evidência neste commit.
- `git status` do checkout principal já estava sujo antes do trabalho; permaneceu fora do worktree e não foi alterado.

## Commit

Commit local solicitado: `test: isolate simplified sync harness`. Sem push, deploy ou alteração de remoto.

## Correção T01 — round 1/5

### Achados e alterações

- **WebSocket fora do isolamento HTTP:** `installNetworkGuard` agora exige `BrowserContext.routeWebSocket` e instala um handler para WS/WSS. `ws://` e `wss://` passam ao servidor somente quando o hostname é loopback; qualquer outro destino é fechado com código 1008. A lista `blockedRequests` recebe somente esquema, host e caminho, omitindo credenciais, query e fragmento. O Playwright resolvido no ambiente é 1.65.1 e contém essa API.
- **Comparador de IDs não transitivo:** a chave documentada é tipo seguido de valor canônico: IDs numéricos primeiro em ordem numérica; IDs textuais depois em ordem lexical. A ordenação não alterna entre critérios conforme o par comparado.

**Correção do inventário de ferramentas:** o runtime Playwright foi resolvido em `C:\Projetos\estudo-organizado\node_modules\playwright`, versão 1.65.1, e os tipos/implementação incluem `routeWebSocket`. Isso corrige a menção anterior de pacote Playwright ausente. E2E com browser e Emulator não foi executado nesta rodada.

### RED/GREEN

- **RED ordenação:** `npm run test:unit -- tests/unit/simple-harness-guard.test.js` falhou na asserção do caso `2`, `10`, `"11"`: a implementação anterior produziu `["11", 2, 10]` em vez de `[2, 10, "11"]` (3 testes passaram, 1 falhou).
- **RED WebSocket:** após incluir o caso de política WS/WSS, o mesmo comando falhou porque o harness não exportava o instalador/handler de WebSocket (`expected 'undefined' to be 'function'`); o teste de ordenação também permaneceu falhando. Nenhum socket foi aberto.
- **GREEN:** `npm run test:unit -- tests/unit/simple-harness-guard.test.js` passou com **5/5 testes**. A cobertura unitária permite `ws://127.0.0.1` e `wss://[::1]`, fecha `ws://` e `wss://` externos, comprova registro sem query/credenciais e repete a ordenação de IDs mistos com saída `[2, 10, "11"]`.
- **Iteração da fixture:** uma tentativa de duplicar o ID numérico foi recusada corretamente pelo validador de backup (`duplicate entity id`); removi o registro duplicado e mantive a repetição da ordenação na mesma fixture válida. A execução GREEN final acima é posterior a esse ajuste.
- **Higiene:** `git diff --check` passou sem erros.

### Limites e auto-revisão desta correção

- A política WebSocket foi exercitada diretamente no handler registrado por `routeWebSocket`, por doubles de contexto/rota. E2E com Chromium e Emulator continua **NOT_RUN**, conforme indisponibilidades registradas acima; não se alega integração de browser nem benchmark.
- Alterações restritas a `tests/e2e/simple-harness.js`, `tests/unit/simple-harness-guard.test.js` e este relatório. Sem dependências, backend real, push ou deploy. Esta correção é registrada em commit novo, sem amend do commit T01.

## Correção T01 — round 2/5

### Achado e ajuste

- **Cleanup deixava a rota WebSocket ativa:** extraí `removeNetworkGuard`, chamado tanto pelo cleanup do harness quanto pelo teste. Ele desregistra HTTP com o handler original, desativa o matcher WebSocket e, quando disponível, chama `unrouteWebSocket` com as referências exatas do matcher e handler instalados; por fim remove o contexto do mapa.
- **Compatibilidade da API instalada:** Playwright 1.65.1 não declara/exibe `unrouteWebSocket` em seus tipos/runtime. Nessa versão, a rota foi registrada com matcher-predicado que retorna falso após cleanup, então as conexões seguintes deixam de ser interceptadas e seguem o comportamento padrão de conexão. O teste double também cobre o caminho de API explícita e verifica identidade das referências.

### RED/GREEN e comandos

- **RED:** `npm run test:unit -- tests/unit/simple-harness-guard.test.js` falhou em 1/5: `removeNetworkGuard is not a function`, reproduzindo a ausência de desregistro antes da correção (os outros 4 passaram).
- **GREEN:** o mesmo comando, após o ajuste, passou com **5/5 testes**. O double registra o matcher/handler, confirma ambos ativos antes do cleanup, verifica `unrouteWebSocket(matcher, handler)` com as mesmas referências, confirma o matcher inativo e que o contexto saiu do mapa.
- **Verificação:** `git diff --check` PASS; E2E/Chromium e Emulator NOT_RUN, sem conexão a backend real.
- Novo commit local desta rodada: registrado após a verificação; sem amend, push ou deploy.
