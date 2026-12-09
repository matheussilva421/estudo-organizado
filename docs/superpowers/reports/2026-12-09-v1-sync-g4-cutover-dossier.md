# Dossiê G4 — Estudo Organizado V1: Simplificação da Sincronização

> **Documento histórico.** O fechamento técnico vigente está em [2026-12-09-v1-sync-pre-g4-closeout.md](./2026-12-09-v1-sync-pre-g4-closeout.md). Este dossiê registra o estado anterior ao runtime simple de produto e não deve ser usado como evidência final.

**Data:** 09/12/2026

**Candidato de código:** `0692c61c9826cd123d546b46b8ecc2713836f4e7`

**Classificação:** `V1_SIMPLIFICATION_CUTOVER_BLOCKED_WITH_EVIDENCE`

**Decisão:** **NO-GO para cutover. G4 não solicitado.**

## 1. Resultado executivo

T00–T14 foram reexecutadas no worktree isolado até onde a autorização local permite. A matriz técnica local agora inclui sucesso real de Rules no Emulator, offline/PWA e a suíte E2E completa. A revisão independente aprovou o fechamento técnico local de G3 para fins de evidência, mas não o cutover.

G4 permanece bloqueado porque G1 não tem dados acadêmicos reais, UID/geração, pendências, inventário de dispositivos, backup acadêmico restaurado nem identidade autenticada de Firebase/Cloudflare. Sem esses elementos não há como provar preservação de dados reais ou gerar um conjunto exato e responsável de ações de migração. Nenhuma ação remota foi executada.

T15–T18 não foram iniciadas. Produção continua em 10.21. A V2 e o checkout principal foram preservados.

## 2. Identidade e contrato do dossiê

| Campo | Valor |
|---|---|
| Repositório | `https://github.com/matheussilva421/estudo-organizado` |
| Baseline remota | `0b50d74bc1bb3eade28019d3d78d8cc447f7de7a` |
| Branch local | `codex/v1-sync-simplification`, sem push |
| SHA candidato | `0692c61c9826cd123d546b46b8ecc2713836f4e7` |
| Versão candidata | 10.70 |
| SHA base documental anterior | `e92fdfc18516835ce11c433b4db31c4984734e01` |
| Schema de origem | V1 schema 12; Reta Final schema 2 |
| Schema alvo | controle schema 1; `v1SimpleNamespaces/{generation}` |
| Produção observada | 10.21; `origin/main 0b50d74b…` |
| V2 remota | `7319faea783d3dab3120ce6cb6a56ce5faae8a8d` |
| Firebase público | projeto `app-de-estudos-14564` |
| Hosting | Worker `estudo-organizado`, binding `ASSETS` |
| Backup independente | `scripts/cloudflare-worker.js`, `ESTUDO_KV`, chave mutável `estudo_estado_v1` |

Plano Spark, billing e quotas efetivas do Firebase, além de identidade/quotas do Cloudflare Free, continuam **NOT_RUN**. O candidato não criou ou habilitou recurso pago.

## 3. Gates

| Gate | Estado | Evidência |
|---|---|---|
| G0 | PASS | SPEC, plano e GOAL aprovados; hashes do pacote validados no preflight. |
| G1 | BLOCKED | Backup Git restaurável existe, mas não há export acadêmico, UID/geração, pendências, dispositivos ou console autenticado. |
| G2 | PARCIAL | E2E 220 PASS/6 skips, PWA 2/2, offline/reload e UI exercitados; benchmark formal de 10 minutos, quotas e baseline de consumo permanecem **NOT_RUN**. |
| G3 | PASS TÉCNICO LOCAL / CUTOVER BLOQUEADO | Rules no Emulator 55/55, fence, conversão/rollback e boot de autoridade revisados; paridade de produto completa A03/A05–A09 permanece **NOT_RUN**, e G1 impede o corte. |
| G4 | NÃO SOLICITADO | Falta G1 e a autorização específica exigida pelo GOAL. |
| G5–G7 | NÃO INICIADOS | Dependem de G4. |

## 4. Backup e inventário

O backup de código do T00 está em `.goal-work/private-backups/20261207-141818/`:

- bundle Git verificado: `DFE2E44FE9DBE5E3ABA8CDD6A1CA17FBDE4DA1EC95A448DB705F162F6C5B2D42`;
- patch rastreado: `477E9E4352305B9BE74CACABAE2DBAE6268E6941F4B6F80A42231CD970573D41`;
- untracked: `C0C0CE019D19D77572B120E3C9182C19C3E16D3F649BEEC11BB056681CE09215`;
- restauração isolada: 42/42 arquivos, com normalização de CRLF.

Esse backup não contém dados acadêmicos e não integra o ZIP. Não há UID real, inventário de dispositivos, pendências, tombstones, recibos ou export por dispositivo para provar que uma migração preservaria os dados. `adb` não está disponível. Dados pessoais não foram exportados nem incluídos na evidência.

## 5. Conversão, manifesto e rollback

O alvo representa `editais`, `disciplinas`, `eventos`, `habitos`, `retaFinalBlocos`, `meta` e `tombstones` em `users/{uid}/v1SimpleNamespaces/{generation}/{kind}/{docId}`. O codec preserva IDs, topologia, campos independentes, slots nulos, revisões, histórico, hábitos, tombstones e plano ativo; campos operacionais e credenciais são removidos do backup portátil.

`convertLegacy` gera manifesto determinístico com schema, digest por registro/coleção, contagens, IDs excluídos, planos, revisão, completude e hash global. `scripts/simple-sync-migration.mjs` é dry-run por padrão e não implementa mutação remota.

As regras de recuperação continuam:

- múltiplos snapshots ambíguos ou pendências não reconciliadas bloqueiam o cutover;
- recibos ambíguos e conflitos são preservados, nunca reenviados cegamente;
- tombstones impedem ressurreição;
- rollback reverso exige hashes e equivalência semântica;
- com qualquer alteração pós-corte, o modo seguro é forward recovery; nunca restaurar snapshot antigo por cima de dados novos.

Evidência: `tests/unit/simple-migration.test.js` 12/12 e `tests/emulator/simple-migration.test.js` PASS. Migração real e manifesto de dados reais: **NOT_RUN**, porque G1 não fornece escopo verificável.

## 6. Caminho atual e caminho simplificado

| Aspecto | Produção atual | Candidato simple |
|---|---|---|
| Escritor ativo | worker/listeners legados | repositório simple via SDK e comandos explícitos |
| Persistência | IndexedDB/estado legado | `persistentLocalCache` e multi-tab do Firebase singleton |
| Leitura remota | polling/listeners legados | `onSnapshot` incremental |
| Firestore manual | engine legado | adapter opt-in com `waitForPendingWrites` e ACK |
| Cloudflare manual | Worker de chave única | aceita somente transporte que prove snapshots imutáveis |
| Ativação | ativa no caminho legado | gate de autoridade implementado; runtime simple completo pertence a T15 |

O app agora lê `v1SimpleControl/current` exclusivamente via `getDocFromServer`. Controle ausente (`null`) permite legado; `maintenance` e `simple` impedem o início do worker legado, e falha/timeout resulta em `blocked`, sem promoção. O E2E `v1-authority-boot.spec.js` prova os três estados no boot real. O caminho simple de produção e seus botões não são ativados por este candidato antes de T15.

## 7. Rules, fence e Service Worker

O candidato de Rules agora:

- valida controle e geração ativa;
- bloqueia escritas legadas em `maintenance`/`simple`;
- limita o namespace à geração ativa;
- valida forma essencial de `editais`, `disciplinas`, `eventos`, `habitos`, `retaFinalBlocos`, `meta` e `tombstones`;
- valida documentos de staging de Reta Final;
- rejeita campos operacionais/credenciais conhecidos;
- preserva campos de extensão do domínio em vez de impor allowlists que perderiam dados.

Emulator: **55/55 PASS**, incluindo escritas válidas de todas as coleções, schemas inválidos, campos secretos, fence monotônico, UID/geração e escrita legada enfileirada offline. Limpeza de dados remotos não foi executada.

Foi corrigido um defeito real no Service Worker: `sw-register.js` passou a ser carregado como módulo e o cache agora encontra assets por origem+caminho quando a query de versão difere. PWA: **2/2 PASS** com offline/reload e troca de controller.

Riscos P2 aceitos e documentados: leitura de documentos de domínio não reaplica o schema (escritas são validadas), e campos desconhecidos são permitidos por exigência de preservação de extensões. Nenhum P0/P1 material foi confirmado pela revisão final.

## 8. Regressão final

Ambiente: Windows, Node 26.13.0, npm 12.2.2, Vitest 3.2.7, Playwright 1.65.1, Chrome 158 e JRE Temurin 21.0.13.1 portátil.

| Verificação | Resultado | Evidência |
|---|---|---|
| `npm test` | **208 arquivos, 3.466 testes PASS** | `.goal-work/evidence/g3-npm-test-10.70.log` |
| Emulator Rules/Auth | **12 arquivos, 55 testes PASS** | `.goal-work/evidence/g3-test-rules-emulator-final-2.log` |
| E2E release | **220 PASS, 6 skipped, 0 falhas** | `.goal-work/evidence/g3-e2e-release-final-226.log` |
| PWA dedicada | **2/2 PASS** | `.goal-work/evidence/g3-pwa-10.70.log` |
| ESLint | **0 erros, 3.129 avisos preexistentes/não impeditivos** | `.goal-work/evidence/g3-lint-full-final.log` |
| Bundle Firebase | PASS, bundle inalterado | `.goal-work/evidence/g3-build-10.70.log` |
| `bump:check` | PASS, 10.70 | `.goal-work/evidence/g3-bump-check-10.70.log` |
| `git diff --check` | PASS | `.goal-work/evidence/g3-diff-check-10.70.log` |

Os 6 skips do E2E são deliberados: quatro harnesses `test.skip` para cenários ainda sem controlador isolado e os dois testes PWA, executados separadamente com `SIMPLE_PWA_E2E=1` e aprovados 2/2. Dispositivo físico, quotas reais, console e produção continuam **NOT_RUN**.

## 9. Matriz A01–A20 no fechamento

A tabela detalhada está em [MAPA-ENTIDADES-E-ROTAS.md](./MAPA-ENTIDADES-E-ROTAS.md), seção de fechamento G3.

- A01–A02: PASS no harness V1 de primeiro acesso/cache/offline; não equivalem ao runtime simple em produção.
- A03: **NOT_RUN** no caminho simple; `simple-domain` ainda é scaffold skipado.
- A04: PASS no cenário sintético A→delete→B com dois clientes; dados reais não executados.
- A05–A09: **NOT_RUN** no caminho simple; há cobertura legada/E2E, mas não paridade de produto simple completa.
- A10: PASS no harness sintético de múltiplos contextos.
- A11: PARTIAL — unitários de conflito/tombstone; cliente antigo real não executado.
- A12: PASS de fence/segurança no Emulator; quota ambígua real não medida.
- A13: PARTIAL — adapter/ACK unitários; botão simple não é ativado em produção.
- A14: PASS com transporte sintético imutável; Worker real permanece inseguro e não foi acessado.
- A15: PARTIAL — JSON/restore unitários e E2E legados; backup/Drive real não executado.
- A16: PARTIAL — conversão/rollback sintéticos; migração real bloqueada por G1.
- A17: PASS no PWA/E2E de cache e estabilidade exercitada; profiling amplo não medido.
- A18: **NOT_RUN** — benchmark formal de 10 min e quotas.
- A19: PASS no Emulator de Rules/UID/segredo; backend real não exercitado.
- A20: **BLOCKED/NOT_RUN** — sem dados/dispositivo reais e sem G4.

## 10. Revisão independente e decisão

A revisão independente final emitiu **`APPROVED_FOR_BLOCKED_G4`**: nenhum P0/P1 material restante nas correções, critérios técnicos locais de G3 atendidos, mas G1 e autorização impedem a migração. O relatório está em `.superpowers/sdd/2026-12-07-v1-sync-simplification/G3-final-review.md`.

Isso não é autorização de G4. Não há dados reais, inventário de dispositivos, quotas verificadas ou SHA remoto publicado.

## 11. Ações necessárias antes de um novo pedido de G4

1. Restaurar G1: export acadêmico completo, UID/geração, pendências, tombstones, recibos, conflitos, dispositivos e backup acadêmico restaurado.
2. Confirmar no console as identidades e limites Spark/Free sem revelar credenciais.
3. Implementar o Worker de backup imutável e o runtime simple de produção de T15, com o controle e os botões efetivamente ligados.
4. Fechar a matriz de paridade simple A03/A05–A09 e o benchmark formal de 10 minutos/quotas.
5. Produzir um novo SHA candidato e novo dossiê aprovado. Somente então o G4 poderá ser solicitado.

## 12. Plano condicional, janela e rollback

Nenhuma janela está agendada. Se um G4 futuro for autorizado, a ordem seria: backup completo e restauração isolada; publicação de Rules/Worker candidatos; provisionamento de controle `legacy`; conversão dry-run e staging; verificação semântica; `maintenance`; migração; ativação `simple`; validação de cliente novo/antigo; legado em recuperação sem escritor ativo.

Abortar em qualquer divergência de hash/ID/relação, perda/duplicação de pendência, escrita legada após maintenance, erro de autenticação, falha de quota, backup não verificado, Rules recusando operação essencial ou dois escritores. O ponto de não retorno é a primeira escrita confirmada no namespace simple; depois dele, somente forward recovery é permitido.

## 13. Custos, privacidade e pacote

O ZIP `ESTUDO-ORGANIZADO-V1-SYNC-SIMPLIFICATION-G4-REVIEW.zip` inclui documentos aprovados, este dossiê, mapa, diff, relatórios T01–T14, revisão final, logs, estado Git e `SHA256SUMS.txt`. Backups privados, caches, JRE/Playwright, `node_modules`, UIDs, dados acadêmicos e credenciais ficam fora.

O candidato não habilita billing, Blaze ou serviço pago. As quotas Spark/Free não foram verificadas. O Cloudflare atual tem chave mutável e não é aceito pelo caminho de backup imutável; nenhum Worker foi publicado.

**Conclusão:** avanço técnico local comprovado, G1 externo ainda bloqueado, G4 **não solicitado**, produção intocada e T15–T18 paradas.
