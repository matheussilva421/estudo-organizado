# Matriz final de aceite — V1 simplificado

**Data:** 12/12/2026  
**Código publicado:** 10.87 — `1f863ab4`  
**Classificação:** `V1_PRODUCTION_ACCEPTANCE_COMPLETE_WITH_EXTERNAL_LIMITATIONS`

As linhas A01–A20 preservam a evidência de 11/12. A atualização de 12/12
reexecutou os itens de escrita real, Firestore manual e substituição da Reta
Final; os demais itens mantêm a evidência histórica indicada.

## A01–A20

| ID | Resultado | Commit/ambiente | Evidência e limitação |
|---|---|---|---|
| A01 | PASS | 10.82 / produção | Login Google existente, boot sem novo consentimento e hidratação da conta. Cache frio em dispositivo novo: NOT_RUN. |
| A02 | PASS | 10.87 / PWA dedicado | Shell frio, reload e navegação offline na mesma release; 2/2 PASS em 12/12. Dispositivo físico: NOT_RUN. |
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
| A13 | PASS | 10.87 / produção | Botão manual Firestore confirmou “Dados atualizados na nuvem” após a importação; reload manteve o plano novo. |
| A14 | PASS contrato / NOT_RUN manual | Worker remoto | Worker `estudo-sync-api` e rotas imutáveis preservados; URL/token não estão configurados no perfil, então o envio manual real permanece NOT_RUN. |
| A15 | PASS sintético | Testes/Emulator | Envelope, parcial, legado, prévia e restauração isolada. Restauração real: NOT_RUN. |
| A16 | PASS | Migração real | 863 documentos, 5 lotes, 0 divergências; origem preservada. |
| A17 | PASS | 10.87 / produção + PWA | PWA dedicado 2/2 PASS; profiling físico: NOT_RUN. |
| A18 | PASS | 10.87 / produção | 10m05s em 12/12: `bodyLen` 13.489 e 1.905 nós idênticos, “Tudo sincronizado”, plano novo/0-106/176,7h, sem erros de console ou rebuild visível. |
| A19 | PASS | Rules remotas + Emulator | Rules publicadas; controle `simple`; 56/56 testes de fence/segurança. |
| A20 | PASS | Produção | Main, push e deploy 10.87; suíte unitária 216 arquivos/3.524 testes PASS; escrita real comprovada pela substituição da Reta Final. |
| A21 | PASS | 10.87 / produção + Firestore | Plano antigo `rfplan_mx8wymixbw8ghxe` removido; novo `rfplan_mxl1zuxtb0qg6ph`, 106 blocos/10.600 min/53 dias, confirmado no `v1SimpleNamespaces`, após reload e após Firestore manual. 232 eventos automáticos antigos removidos sem sessões; 106 novos eventos; 329 ativos. |

## G0–G7

| Gate | Estado | Evidência |
|---|---|---|
| G0 | PASS | SPEC, plano, GOAL e decisões aprovados e preservados. |
| G1 | PASS | Baseline remota `3624b325…`, export integral, UID/geração, backup e recuperação demonstrada. |
| G2 | PASS sintético | Runtime simple, offline/reload, botões, benchmark e idle no candidato. |
| G3 | PASS | Rules/fence 56/56, conversão dry-run, revisão independente e migração real 863/0. |
| G4 | PASS | Autorização específica registrada; Rules, Worker, maintenance, migração, ativação e deploy executados. |
| G5 | PASS | Uma autoridade `simple`, destino completo, release 10.82 servida e origem preservada. |
| G6 | PARTIAL | Desktop, Firestore, PWA e idle real PASS; Cloudflare manual e dispositivos físicos NOT_RUN. |
| G7 | PASS técnico | Main/deploy 10.87 coerentes, worktree preservado, V2 intocada e freeze ativo; validação externa limitada a Cloudflare/dispositivos. |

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
| T16 | PARTIAL | Desktop/Firestore/offline/idle homologados em 10.87; Cloudflare real e dispositivo físico NOT_RUN. |
| T17 | PASS técnico | Escritor legado inativo no fluxo normal; leitores e recuperação preservados. |
| T18 | PASS | Relatório, matrizes, ZIP e suíte 3.524/3.524; validação externa explicitamente limitada a Cloudflare/dispositivos. |

## Freeze

`DEVELOPMENT_FREEZE = ACTIVE`  
`FEATURE_FREEZE = ACTIVE`  
`AUTOMATIC_SYNC_ENGINE = FIRESTORE_SIMPLE`  
`LEGACY_AUTOMATIC_WRITER = DISABLED` no fluxo normal  
`FIRESTORE_SPARK_ONLY = TRUE`  
`CLOUDFLARE_FREE_ONLY = TRUE`  
`V2_PRESERVED = TRUE`
