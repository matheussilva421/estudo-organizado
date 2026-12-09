# Fechamento PRE-G4 — Estudo Organizado V1: Simplificação da Sincronização

**Data:** 09/12/2026  
**Candidato:** `8da5ffaebaf31ffe1f13c7f7e81a4b2c35301b47`

**Versão:** 10.72

**Classificação operacional:** `V1_SIMPLIFICATION_CUTOVER_BLOCKED_WITH_EVIDENCE`

**G4:** não solicitado; nenhuma ação remota executada.

## 1. Resultado executivo

O caminho simple foi concluído e exercitado no runtime real do aplicativo em ambiente sintético (Chromium + Auth/Firestore Emulator + Worker local). A paridade de produto A03/A05–A09 saiu de `NOT_RUN` para `PASS` sintético, os dois botões manuais foram exercitados, o reload offline com Service Worker foi comprovado, e o benchmark/ociosidade foram medidos.

A revisão independente inicial encontrou P1s reais. Eles foram corrigidos antes deste fechamento: reconciliação por snapshot completo, hidratação parcial segura, descarte do runtime na troca de UID, preservação de timer ativo, Worker Cloudflare content-addressed e autenticação fail-closed. A re-revisão final está registrada abaixo.

G4 continua **não autorizado**. G1 permanece bloqueado por dados reais, UID/geração, dispositivos, backup acadêmico restaurado e confirmação de planos/quotas no console. A re-revisão independente também manteve dois bloqueios de produção: atomicidade do ponteiro no Cloudflare KV e política de escrita offline sobre baseline ainda não confirmada. T15–T18 não foram iniciadas; produção, Rules remotas, Worker remoto e V2 permanecem intocados.

## 2. Identidade

| Campo | Valor |
|---|---|
| Repositório | `matheussilva421/estudo-organizado` |
| Branch local | `codex/v1-sync-simplification` |
| Baseline remota | `0b50d74bc1bb3eade28019d3d78d8cc447f7de7a` (produção 10.21) |
| Candidato local | `8da5ffaebaf31ffe1f13c7f7e81a4b2c35301b47` (10.72) |
| Commit anterior | `af12f7db1f632ccd415e5df3a3b8cc4064c67023` (10.71) |
| V2 remota | `7319faea783d3dab3120ce6cb6a56ce5faae8a8d` |
| Firebase público | projeto `app-de-estudos-14564` (Spark declarado; quotas não verificadas) |
| Hosting | Worker `estudo-organizado`, binding `ASSETS` |
| Backup candidato | `scripts/cloudflare-worker-immutable.js`, snapshots content-addressed; sem deploy |

## 3. Mudanças do fechamento

- Runtime simple real ligado ao app quando a autoridade server-side é `simple` e o runtime é sintético/loopback; o worker legado não inicia nesse caminho.
- Comandos explícitos por intenção via action bridge, incluindo confirmações, timer, importação, revisões, hábitos, banca, arquivamento e progresso.
- Projeção com `includeMetadataChanges`, snapshots completos por coleção, reconciliação de exclusões e hidratação em transições de conhecimento.
- Cache de autoridade/projeção e precache do Service Worker para reload offline.
- Preservação de `_timerStart` e tempo local de sessão ativa durante deltas remotos.
- Descarte do runtime na troca/logout de UID e recusa defensiva de reattach a outro UID.
- Worker Cloudflare imutável com chave de conteúdo `immutable-content-v1:<hash>` + ponteiro por `backupId`; conflito concorrente retorna 409 sem sobrescrever conteúdo; `AUTH_TOKEN` ausente falha com 503.
- Configuração Firebase injetada não é mais sobrescrita pelo módulo de produção; isso evita troca silenciosa de projeto quando o SW serve o módulo em cache.

## 4. Verificação final

| Verificação | Resultado | Evidência |
|---|---|---|
| `npm test` | **211 arquivos, 3.481 testes PASS** | `.goal-work/evidence/pre-g4-npm-test-final.log` |
| `npm run test:rules` | **13 arquivos, 56 testes PASS** | `.goal-work/evidence/pre-g4-test-rules-10.72.log` |
| `npm run test:e2e:release` | **238 PASS, 3 skips deliberados, 0 falhas** | `.goal-work/evidence/pre-g4-e2e-release-10.72.log` |
| Grupo E2E simple | **25/25 PASS** | execução dedicada dos 14 arquivos simple |
| PWA dedicada | **2/2 PASS** | `.goal-work/evidence/pre-g4-pwa-10.72.log` |
| Benchmark 128/256 | PASS | `.goal-work/evidence/pre-g4-benchmark-emulator-10.72.log` e `pre-g4-benchmark-simple.json` |
| Ociosidade 10 min | PASS; zero writes, zero mutações e zero long tasks | `.goal-work/evidence/pre-g4-idle-10min.json` |
| ESLint | 0 erros | execução `npm run lint -- --quiet` |
| Bundle Firebase | PASS | `npm run build:firebase` |
| `bump:check` | PASS, 10.72 | execução final |
| `git diff --check` | PASS | execução final |

Skips deliberados do E2E: os dois testes PWA (executados na configuração dedicada, 2/2 PASS) e o benchmark de ociosidade de 10 minutos (executado com `SIMPLE_IDLE_BENCHMARK=1`).

## 5. Benchmark comparativo

Baseline: caminho legado `snapshots/main` completo, preservado da 10.21. Candidato: repositório/projeção simple por entidade. Medição no Firestore Emulator, sem equivaler a latência ou faturamento de produção.

| Dataset | Documentos | Cold start | Segunda sessão | Patch 1 evento até ACK | Snapshot legado | Bytes do evento vs snapshot |
|---|---:|---:|---:|---:|---:|---:|
| 128 blocos | 223 | 125,0 ms | 89,8 ms | 33,4 ms | 39,5 ms | 164 B vs 39.563 B |
| 256 blocos | 351 | 102,2 ms | 92,9 ms | 28,7 ms | 29,7 ms | 164 B vs 60.011 B |

O candidato grava um único documento por intenção, em vez de reescrever o snapshot completo. A propagação A→B foi confirmada nos dois datasets. O benchmark é de protocolo/Emulator; não mede rede real, billing oficial ou aparelho físico.

## 6. Matriz A01–A20

| ID | Estado | Evidência/limitação |
|---|---|---|
| A01 | PASS sintético | Auth Emulator, primeiro acesso, cache frio e isolamento UID; login Google real NOT_RUN. |
| A02 | PASS sintético | reload offline com SW e projeção cacheada; dispositivo físico NOT_RUN. |
| A03 | PASS | E2E cria/edita/exclui, reload e segundo cliente sem eco. |
| A04 | PASS sintético | Reta Final A→delete→B, reload e segundo cliente; dados reais NOT_RUN. |
| A05 | PASS | Calendário/Ciclo e referências após hidratação server-side. |
| A06 | PASS | Timer, pausa, sessão, histórico e offline/reconexão. |
| A07 | PASS | Edital, disciplina, assunto, importação, arquivamento, revisão, hábito e banca. |
| A08 | PASS | Sessão cronometrada e convergência de status/tempo/sessão. |
| A09 | PASS | Home, Study Organizer, dashboard, histórico e estatísticas. |
| A10 | PASS sintético | Contextos isolados e dois clientes; dois aparelhos físicos NOT_RUN. |
| A11 | PARTIAL | conflitos/tombstones unitários e recuperação; escrita offline sobre baseline não confirmada ainda pode aplicar LWW no campo e exige decisão de G4. |
| A12 | PARTIAL | quota simulada, rejeição, offline e reload PASS; política de conflito offline e quota oficial NOT_RUN. |
| A13 | PASS local | botão Firestore, dedupe, offline e confirmação no Emulator; produção NOT_RUN. |
| A14 | PARTIAL/BLOQUEADO | semântica local, dedupe, 401/429/409, timeout, dois escopos e preview PASS; KV Free não oferece CAS atômico para o ponteiro e o Worker remoto NOT_RUN. |
| A15 | PASS de contrato | envelope, parcial, legado, preview e restauração isolada; Drive/restore real NOT_RUN. |
| A16 | PARTIAL | conversão/rollback sintéticos; migração real bloqueada por G1. |
| A17 | PASS sintético | PWA, offline/reload, sem overflow; profiling físico NOT_RUN. |
| A18 | PASS | 10 min idle com zero writes/mutações; quotas oficiais NOT_RUN. |
| A19 | PASS Emulator | Rules/UID/segredo/fence 56/56; Rules remotas não aplicadas. |
| A20 | BLOCKED/NOT_RUN | sem G4, deploy, dispositivo real ou produção. |

## 7. Gates

| Gate | Estado |
|---|---|
| G0 | PASS — documentos aprovados e preservados. |
| G1 | BLOCKED — falta inventário/export acadêmico real, UID/geração, pendências, dispositivos, restauração isolada e confirmação Spark/Free no console. |
| G2 | PASS sintético no escopo local — runtime simple, offline/reload, botões, benchmark e idle; decisões de concorrência de produção pendentes. |
| G3 | PASS técnico local / CUTOVER BLOQUEADO — Rules/fence 56/56, conversão/rollback e revisão; G1 e os dois bloqueios de produção impedem o corte. |
| G4 | NÃO SOLICITADO — nenhuma autorização específica; T15–T18 paradas. |
| G5–G7 | NÃO INICIADOS. |

## 8. Checklist G1 para o usuário

1. Informar conta Firebase autenticada e geração/namespace que será migrada, sem enviar token ou senha.
2. Confirmar no console Firebase o plano **Spark**, projeto `app-de-estudos-14564`, quotas e ausência de billing/Blaze.
3. Confirmar no Cloudflare Free a identidade do Worker de hosting, o Worker/KV de backup e os limites de chave/valor/storage.
4. Exportar academicamente o estado real completo, incluindo pendências, conflitos, tombstones, recibos e revisões; registrar hash e local protegido.
5. Restaurar esse export em ambiente isolado e comprovar equivalência semântica por entidade/ID/relação.
6. Inventariar desktop, Android/tablet e versões; indicar dispositivo com possível pendência offline.
7. Definir janela, alvo, escopo e rollback autorizados para G4; a autorização deve citar este dossiê/SHA e as ações concretas.

Sem os itens acima, o cutover não deve ser autorizado. Nenhum dado acadêmico real foi incluído neste relatório ou no ZIP.

## 9. Riscos e limitações

- Emulator e Worker local não substituem quotas, latência, rede ou dispositivos reais.
- O Worker content-addressed preserva conteúdos concorrentes e retorna 409 ao perdedor; a publicação remota ainda exige validação contra o KV/Free real e autorização G4.
- A hidratação parcial preserva o estado local até o tipo dependente ficar conhecido; a UI pode mostrar dados locais antes da confirmação server-side, sem escrita por listener.
- O idle final registrou zero long tasks, zero writes e zero mutações de DOM em 10 minutos; ainda não é um perfil de CPU de dispositivo físico.
- O caminho simple está limitado ao runtime sintético/loopback; ativá-lo em produção continua sendo T15 e exige G4.

### 9.1 Revisão independente pós-correções

A segunda revisão confirmou como fechados: snapshot completo contra órfãos, hidratação parcial, dispose na troca de UID, timer ativo, allowlist de ações e autenticação fail-closed. Ela manteve **BLOCKED** para dois pontos que não devem ser resolvidos por um patch local apressado:

1. **Cloudflare KV sem CAS atômico.** O Worker content-addressed preserva os conteúdos concorrentes, mas o ponteiro por `backupId` ainda pode mudar entre regiões sob corrida. Para produção, a decisão exige Durable Object/D1 ou contrato de snapshot ID derivado do conteúdo; nenhum recurso pago ou deploy foi criado.
2. **Edição offline sobre baseline não confirmada.** O patch por campo pode sobrescrever uma alteração concorrente do mesmo campo quando o Firestore reconectar. A correção exigiria decisão de produto/arquitetura (conflito explícito, rebase ou operação online-only) sem reintroduzir uma segunda fila automática, o que a SPEC proíbe.

Esses pontos, somados a G1, tornam o G4 **NO-GO** neste momento. O candidato é recuperável e local; não há autorização para publicá-lo.

## 10. Pacote de evidências

O ZIP `ESTUDO-ORGANIZADO-V1-SYNC-SIMPLIFICATION-PRE-G4-CLOSEOUT.zip` reúne este relatório, a matriz, o checklist G1, o diff baseline→candidato, estado Git, logs de testes, benchmark, idle, Worker candidato e `SHA256SUMS.txt`. Backups privados, JRE, `node_modules`, caches, dados acadêmicos e credenciais ficam fora.

## 11. Próxima ação

1. Restaurar G1 com o checklist da seção 8.
2. Decidir, sob G4, o armazenamento atômico do Worker de backup e a política de conflito offline.
3. Somente então autorizar T15–T18. Não executar push do candidato, deploy, Rules remotas ou migração antes de autorização específica.
