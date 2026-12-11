# Matriz final de aceite — V1 simplificado

**Data:** 11/12/2026  
**Código publicado:** 10.83 — `201629d3`  
**HEAD documental:** `6902f0505ec8a4e9e3a3a62f3303acd9ba2ce869`  
**Classificação:** `V1_SIMPLIFICATION_PARTIAL_WITH_EVIDENCE`

## A01–A20

| ID | Resultado | Commit/ambiente | Evidência e limitação |
|---|---|---|---|
| A01 | PASS | 10.82 / produção | Login Google existente, boot sem novo consentimento e hidratação da conta. Cache frio em dispositivo novo: NOT_RUN. |
| A02 | PASS | 10.82 / produção + E2E | Reload com Service Worker e assets `?v=10.82`; offline sintético já validado. Offline em dispositivo físico: NOT_RUN. |
| A03 | PASS | 10.82 / E2E | Criação, edição, exclusão e segundo cliente no runtime simple; observação de leitura em produção. |
| A04 | PASS | 10.82 / E2E | Reta Final A→delete→B e substituição de plano no runtime simple. Dados reais não foram mutados para teste. |
| A05 | PASS | 10.82 / produção | Calendário e Ciclo renderizaram os 454 eventos migrados. |
| A06 | PASS | 10.82 / E2E | Timer, pausa, sessão, histórico e reconexão no runtime simple. |
| A07 | PASS | 10.82 / E2E | Edital, disciplina, assunto, importação, arquivamento, revisão, hábito e banca. |
| A08 | PASS | 10.82 / E2E | Convergência de status, tempo e sessão cronometrada. |
| A09 | PASS | 10.82 / produção | Página inicial, Study Organizer, dashboard e estatísticas renderizaram. |
| A10 | PASS sintético | 10.82 / E2E | Contextos isolados e dois clientes; dois aparelhos físicos: NOT_RUN. |
| A11 | PARTIAL | 10.82 / IndexedDB | 6 operações legadas pendentes e 253 conflitos históricos preservados; sem replay automático. |
| A12 | PASS sintético | 10.82 / E2E | Quota simulada, rejeição, offline e reload; quota oficial do console: NOT_RUN. |
| A13 | PASS | 10.82 / produção | Botão manual Firestore confirmou “Dados atualizados na nuvem”. |
| A14 | PASS de contrato | Worker remoto | Snapshots content-addressed; 401 sem token; 204 em OPTIONS. Envio manual com token real: NOT_RUN. |
| A15 | PASS sintético | Testes/Emulator | Envelope, parcial, legado, prévia e restauração isolada. Restauração real: NOT_RUN. |
| A16 | PASS | Migração real | 863 documentos, 5 lotes, 0 divergências; origem preservada. |
| A17 | PASS | 10.82 / produção | PWA recarregou e atualizou para 10.82 sem limpar dados. Profiling físico: NOT_RUN. |
| A18 | PASS pré-G4 / NOT_RUN produção | Runtime candidato | 10 min de ociosidade com zero writes, zero mutações de DOM e zero long tasks antes do corte; produção não repetida. |
| A19 | PASS | Rules remotas + Emulator | Rules publicadas; controle `simple`; 56/56 testes de fence/segurança. |
| A20 | PARTIAL | Produção | Main, push e deploy 10.83; reteste de escrita real e offline permanecem pendentes. |

## G0–G7

| Gate | Estado | Evidência |
|---|---|---|
| G0 | PASS | SPEC, plano, GOAL e decisões aprovados e preservados. |
| G1 | PASS | Baseline remota `3624b325…`, export integral, UID/geração, backup e recuperação demonstrada. |
| G2 | PASS sintético | Runtime simple, offline/reload, botões, benchmark e idle no candidato. |
| G3 | PASS | Rules/fence 56/56, conversão dry-run, revisão independente e migração real 863/0. |
| G4 | PASS | Autorização específica registrada; Rules, Worker, maintenance, migração, ativação e deploy executados. |
| G5 | PASS | Uma autoridade `simple`, destino completo, release 10.82 servida e origem preservada. |
| G6 | PARTIAL | Desktop e Firestore PASS; Cloudflare manual, dispositivo físico e idle de produção NOT_RUN. |
| G7 | PASS técnico | Main/deploy coerentes, worktree preservado, V2 intocada e freeze ativo; validação externa pendente. |

## T00–T18

| Tarefa | Estado | Observação |
|---|---|---|
| T00 | PASS | Preflight e manifesto SHA-256 validados. |
| T01 | PASS | Guardas, harness e contratos locais. |
| T02 | PASS | Sessão Firebase e autoridade. |
| T03 | PASS | Repositório simple e projeção. |
| T04 | PASS | Comandos de domínio e adaptação de estado. |
| T05 | PASS | Reta Final simple. |
| T06 | PASS | Recuperação e retorno legado. |
| T07 | PASS | Offline/cache e replay controlado. |
| T08 | PASS | Status e indicador de sincronização. |
| T09 | PASS | Política D e conflitos. |
| T10 | PASS | Backup manual Cloudflare e Worker imutável. |
| T11 | PASS | Service Worker, performance e prova G2. |
| T12 | PASS | Conversão, manifesto e rollback. |
| T13 | PASS | Cutover, fence e ativação. |
| T14 | PASS | Evidências pré-G4, benchmark, idle e revisão. |
| T15 | PASS | Rules, Worker, maintenance, migração, verificação e ativação `simple`. |
| T16 | PARTIAL | Desktop/Firestore homologados; Cloudflare real, dispositivo físico e idle de produção NOT_RUN. |
| T17 | PASS técnico | Escritor legado inativo no fluxo normal; leitores e recuperação preservados. |
| T18 | PARTIAL | Relatório, matrizes e ZIP produzidos; reteste real pós-10.83 e cenários offline/legado ainda pendentes. |

## Freeze

`DEVELOPMENT_FREEZE = ACTIVE`  
`FEATURE_FREEZE = ACTIVE`  
`AUTOMATIC_SYNC_ENGINE = FIRESTORE_SIMPLE`  
`LEGACY_AUTOMATIC_WRITER = DISABLED` no fluxo normal  
`FIRESTORE_SPARK_ONLY = TRUE`  
`CLOUDFLARE_FREE_ONLY = TRUE`  
`V2_PRESERVED = TRUE`
