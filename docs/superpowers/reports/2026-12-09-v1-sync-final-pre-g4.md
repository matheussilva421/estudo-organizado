# Estudo Organizado V1 — fechamento final pré-G4

**Data:** 09/12/2026

**Candidato:** `9e446b7274839777f1d2fd4dbfc98b0fcaa9d2bf` — versão `10.78`

**Produção:** `0b50d74bc1bb3eade28019d3d78d8cc447f7de7a` — 10.21

**Classificação:** `V1_PRE_G4_READY_WITH_EXPLICIT_RESIDUAL_RISKS`

**G4:** não autorizado. Nenhum push, deploy, alteração de Rules remotas, migração real ou ativação do protocolo novo foi executado.

## 1. Resultado

A simplificação está implementada no worktree candidato e coberta por testes locais, Emulator e Chrome real. A Política D substitui a escrita offline cega por preservação de intenção e reaplicação condicional. O retorno tardio de um cliente 10.21 foi exercitado com estado/outbox legado real no IndexedDB, fence por Rules e recuperação sem ressurreição ou sobrescrita de dados novos. A descoberta de backups Cloudflare foi fechada para um navegador novo e o plano Free foi confirmado no console.

O que permanece fora de alcance é a prova de que todo dispositivo desconhecido retornará, o export remoto integral pela UI e a homologação física. A estratégia de retorno tardio reduz esse risco, mas não o elimina; a decisão é de G4.

## 2. Política D

| Operação | Implementação |
|---|---|
| Consulta offline | Projeção cacheada e leitura sem escrita. |
| Cronômetro | Ações `localOnly`, sem comando remoto. |
| Nova sessão | ID estável e criação permitida offline. |
| Campos independentes | Patch por campo com pré-condição CAS transacional. |
| Preferências não críticas | LWW em `meta/config`, `cronoLivre` e `bancaRelevance`. |
| Edição acadêmica com baseline offline | Rascunho recuperável com `pendingWrites` e `pendingPreconditions`; nada é enviado até o botão manual. |
| Mesmo campo alterado | Transação detecta divergência e preserva alternativas; não sobrescreve. |
| Exclusão versus edição antiga | Exclusão só ocorre quando o documento ainda existe; criação/edição sobre documento removido vira conflito. |
| Exclusão estrutural | Mantém validação e confirmação existentes. |
| Reta Final | Publicação controlada por staging e ativação atômica já existente. |
| Restauração | Prévia, confirmação e validação de envelope. |

A reaplicação manual ignora conflitos materiais (`same-field-edit`, `delete-vs-*`, `ambiguous-*`, `legacy-conflict`, entre outros) e mantém o rascunho. Rascunhos de baseline offline e projeção incompleta podem ser reaplicados porque carregam CAS e não sobrescrevem campos divergentes.

Evidência: `tests/unit/simple-domain-commands.test.js` (18), `tests/unit/simple-repository.test.js` (25), `tests/unit/simple-manual-firestore.test.js` (14), `tests/e2e/simple-policy-d.spec.js` (1) e A08/A09.

## 3. Retorno tardio de cliente legado

Cenário executado em `tests/e2e/simple-legacy-return.spec.js`:

1. O cliente A tem estado e outbox legados no IndexedDB, com quatro intenções: patch seguro, conflito no mesmo campo, edição sobre documento removido e criação offline.
2. O cliente B já está no namespace simple e alterou dados independentes, o mesmo campo e removeu um evento.
3. O fence de Rules rejeita o escritor legado; a intenção continua no armazenamento local.
4. O app atualizado lê o estado/outbox legado, converte IDs e compara com a projeção server-side.
5. Duas intenções seguras viram rascunhos com CAS; duas materiais viram conflitos preservados.
6. O botão Firestore reaplica somente as seguras.
7. O evento com campo independente mantém a alteração de B e recebe a de A; o evento com mesmo campo permanece com B; o evento removido não é ressuscitado; a criação offline é confirmada.

Resultado do teste: **PASS** com 4 intenções preservadas, 2 recuperáveis, 2 conflitos e 0 perdas silenciosas. O teste também cobre reload, Service Worker e contexto de navegador isolado. SW antigo, atualização PWA, logout, ACK ambíguo e rejeição por Rules têm cobertura própria na suíte existente.

Leitor legado adicionado somente para leitura: `listLegacyRecoveryScopes` e `readLegacyRecoveryData` em `src/js/sync/v1-next/local.js`. O motor legado não é reativado como segundo escritor.

## 4. Cloudflare

- `GET /backups?uid=&generation=` lista somente metadados de snapshots válidos do escopo, com paginação de `KV.list` e validação de integridade.
- O transporte ganhou `listSnapshots(scope)`.
- Um contexto de navegador novo descobre o backup sem `backupId` local, lê o snapshot, valida o envelope e monta a prévia de restauração.
- O Worker continua content-addressed, sem ponteiro mutável; o mesmo ID não pode apontar para conteúdo diferente.
- O plano Cloudflare confirmado é **Gratuito**: 100.000 requisições/dia, 10 ms de CPU, 50 sub-solicitações, KV 1 GB, 100.000 leituras/dia e 1.000 escritas/exclusões/listas/dia. A descoberta usa uma listagem e uma leitura por snapshot.

Evidência: `tests/emulator/simple-benchmark.test.js`, `tests/unit/simple-cloudflare-worker.test.js`, `tests/unit/simple-cloudflare-transport.test.js`, `tests/e2e/simple-cloudflare-worker.spec.js`.

## 5. G1 — estado autônomo

- Projeto Firebase `app-de-estudos-14564`, plano **Spark**, US$ 0/mês, sem Blaze ativo.
- Firestore `(default)` em `nam5`.
- Controle legado em `v1SyncControl/current`, schema 1, geração presente e `updatedAt` de 24/11/2026. O documento não possui `state`; o candidato fail-closed trata isso como `blocked` até a migração provisionar o estado.
- `v1SimpleControl/current` não existe; produção continua legacy.
- Rules publicadas com 23.471 caracteres, contendo `v1SyncControl` e sem `v1SimpleControl`, `v1SimpleNamespaces` ou `maintenance`. O fence candidato não está remoto.
- Backup acadêmico local: 1.435.469 bytes, SHA-256 `832776336f9c05c646f02d6a2e24503fb3c711fe2eccf1d7379b99410fc4a204`, schema 12, 4 editais, 49 disciplinas, 1.825 assuntos, 792 aulas, 220 eventos, 114 blocos de Reta Final, 3 tombstones de raiz e 2 `entityTombstones`.
- Round-trip do backup: 446 mantidos, 0 removidos, 0 alterados. 57 referências evento→aula ausentes são legadas e foram preservadas, não apagadas.
- Export remoto integral pela UI: **NOT_RUN**; o perfil da aplicação não estava autenticado no Firebase. A árvore remota e o controle foram confirmados, mas não convertidos em um export completo.

G1 permanece **PARTIAL**: o backup local é completo para o estado exportado, mas não prova pendências de dispositivos que nunca retornarem nem substitui um export remoto. O risco está explicitado para a decisão de G4.

## 6. Testes

| Verificação | Resultado |
|---|---|
| `npm test` | **212 arquivos, 3.503 testes PASS** |
| `npm run test:rules` | **13 arquivos, 56 testes PASS** (com Auth/Firestore Emulator em 9099/8085) |
| E2E release | **242 PASS, 3 skips deliberados, 0 falhas** |
| PWA dedicada | **2/2 PASS** |
| Emulação Android/tablet | **1/1 PASS** (Chromium emulado; não é homologação física) |
| Benchmark 128/256 | **PASS**: 1 escrita por intenção; 164 B vs 39.563/60.011 B do snapshot legado |
| Idle 10 min | **PASS** conforme `pre-g4-idle-10min.json` (0 writes, 0 mutações, 0 long tasks) |
| Lint/build/diff/bump | **PASS** após o bump final |

Os 3 skips do E2E são os dois testes PWA e o idle, executados separadamente com as flags dedicadas. Nenhum skip foi convertido em PASS.

### Revisão independente final

Dois revisores independentes revisaram o candidato e os pontos críticos. As passadas encontraram P1 de escopo de rascunho por geração, exclusão concorrente sem comparação do documento inteiro, operação legada já marcada como conflito, `meta` sem `$root`, outbox da geração ativa tratado como legado e perda do tempo local pausado do cronômetro na hidratação. Todos foram corrigidos e provados com testes focados. A passada final, no commit `9e446b7274839777f1d2fd4dbfc98b0fcaa9d2bf`, emitiu **APPROVED** em ambos os pareceres, sem P0/P1 material remanescente.

## 7. Matriz A01–A20

| ID | Estado final | Evidência/limite |
|---|---|---|
| A01 | PASS sintético | Auth Emulator, cache frio, UID isolado; login Google real NOT_RUN. |
| A02 | PASS sintético | reload offline, SW e projeção cacheada; físico NOT_RUN. |
| A03 | PASS | criar/editar/excluir, reload e segundo cliente. |
| A04 | PASS sintético | Reta Final A→delete→B e replacement; dados reais NOT_RUN. |
| A05 | PASS | calendário/Ciclo e referências após hidratação. |
| A06 | PASS | timer, sessão, offline/reconexão e PWA. |
| A07 | PASS | edital, disciplina, assunto, importação, revisão, hábito e banca. |
| A08 | PASS | sessão cronometrada e convergência de status/tempo. |
| A09 | PASS | home, organizer, dashboard, histórico e estatísticas. |
| A10 | PASS sintético | contextos isolados e dois clientes; dois físicos NOT_RUN. |
| A11 | PASS com ressalva | CAS, rascunhos, conflitos e cliente legado; concorrência humana real NOT_RUN. |
| A12 | PASS sintético | quota simulada, rejeição, offline e reload; quota oficial NOT_RUN. |
| A13 | PASS local | botão Firestore, dedupe, offline e confirmação; produção NOT_RUN. |
| A14 | PASS local | descoberta, imutabilidade, 401/429/400/409, timeout e dois escopos; Worker remoto NOT_RUN. |
| A15 | PASS de contrato | envelope, parcial, legado, prévia e restauração isolada; Drive real NOT_RUN. |
| A16 | PARTIAL | conversão/rollback sintéticos; migração real bloqueada por G4. |
| A17 | PASS sintético | PWA 2/2, offline/reload e sem overflow; profiling físico NOT_RUN. |
| A18 | PASS | idle de 10 min e benchmark no Emulator; quotas oficiais NOT_RUN. |
| A19 | PASS Emulator | Rules/fence/UID/segredo 56/56; Rules remotas não aplicadas. |
| A20 | BLOCKED/NOT_RUN | sem G4, deploy, dispositivo físico ou produção. |

## 8. Gates

| Gate | Estado |
|---|---|
| G0 | PASS — documentos e pacote aprovados. |
| G1 | PARTIAL — consoles, plano, Rules e backup local confirmados; export remoto e dispositivos físicos NOT_RUN. |
| G2 | PASS local — runtime simple, Política D, offline/PWA, botões e benchmark. |
| G3 | PASS técnico local — Rules/fence 56/56, retorno tardio, conversão e revisão. |
| G4 | NÃO AUTORIZADO — aguarda decisão específica. |
| G5–G7 | NÃO INICIADOS. |

## 9. Riscos residuais

1. Dispositivos que nunca retornarem não podem ser inventariados; a recuperação só alcança estado/outbox legado presente no navegador. Não há homologação física.
2. O backup real é local; o export remoto integral não foi obtido. A árvore remota e o controle foram apenas confirmados.
3. Conflitos materiais exigem revisão humana; o status mostra atenção, mas a UI de revisão detalhada ainda é mínima.
4. O Worker remoto e as quotas reais de produção não foram exercitados; o plano Free e os limites foram confirmados no console.
5. As 57 referências evento→aula ausentes são legadas e preexistentes; qualquer limpeza exigirá decisão específica.

## 10. Plano exato de G4 (não executado)

1. Confirmar SHA, janela e backup externo; repetir export e restauração isolada.
2. Publicar Rules candidatas e o Worker content-addressed; validar leitura/escrita e fence em ambiente controlado.
3. Provisionar `v1SimpleControl/current` em `maintenance` com a geração alvo, sem promover clientes.
4. Executar conversão dry-run, conferir manifesto/contagens/hashes e preservar pendências e conflitos.
5. Migrar para o namespace simple; validar equivalência semântica e amostras de UI.
6. Ativar `simple`; validar cliente novo, cliente 10.21 tardio, botões Firestore/Cloudflare e recuperação.
7. Rollback: antes da primeira escrita simple, reversão por conversão reversa; depois dela, somente forward recovery. Nunca restaurar snapshot antigo sobre dados novos.

## 11. Pacote

O ZIP `ESTUDO-ORGANIZADO-V1-SYNC-SIMPLIFICATION-G4-READY.zip` contém este relatório, o dossiê, a matriz, evidências sanitizadas dos consoles, inventário do backup, Política D, prova de retorno tardio, Cloudflare, emulação, revisão, diff, estado Git e `SHA256SUMS.txt`. Backups privados, dados acadêmicos, UID, e-mail, Account ID, tokens, `node_modules`, caches e artefatos de teste não entram no ZIP.
