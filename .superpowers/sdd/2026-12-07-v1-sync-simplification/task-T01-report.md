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
