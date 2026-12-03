# Handoff — V1 Sync/UI Stability

**Commits funcionais:** `ef2ba4a5`, `995483c2`, `b5e9010f` e o commit de revisão final
**Versão:** 10.14
**Branch:** `main`, publicada em `db308861`.

## Estado

- Implementação local concluída e revisada.
- Suíte unitária: 192 arquivos, 3.250 testes PASS.
- Firebase Emulator: 8 arquivos, 44 testes PASS.
- E2E: 207/207 cenários PASS em execução dividida. Na passagem comum, 194 passaram; 12 dependentes do Emulator foram repetidos com o Emulator; o cenário nativo skipped passou com Auth Emulator; os 12 multi-dispositivo/offline passaram.
- Importação de edital sem variável de Emulator: 9/9 PASS.
- Ociosidade real de 10 min na build final 10.12: 0 mutações, 0 skeletons, 0 requisições, 0 long tasks, 0 `applyRemoteOperation`; capturas idênticas.
- Pacote final: 383.079 bytes; C: com 242,87 GiB livres; temporários do Emulator removidos.
- Volume sintético: 100 a 5.000 eventos; 5.000 navegam em ~416 ms no Chromium local.
- Push `6dbb5948..db308861` e deploy Cloudflare `92c07d55-cbfb-47b4-b337-7328f402d997` executados em 02/12/2026.
- Produção serve 10.14 no index e no Service Worker; cache `estudo-organizado-v10.14`, reload offline e gate público verificados.
- Sem PR ou escrita em Firebase real.
- A sessão Google autenticada carregou 4 editais, 348 eventos e 128 blocos com “Tudo sincronizado”; 10 min reais tiveram 0 mutações, 0 skeletons, 9 Listen e 2 long tasks (54/53 ms). Modal e scroll foram preservados. O cenário destrutivo de exclusão/importação não foi repetido para preservar os dados.
- P0 corrigido: o registro `meta:planejamentoArquivado` não é mais criado para valor nulo. E2E A→B de 128 blocos passou com 774 operações, 0 conflitos, reload e segundo cliente com 128 blocos; 60 s de ociosidade sem mutações, skeletons, long tasks ou mudança no indicador.
- Limite residual: com 500 blocos, A convergiu, mas a outbox de B não zerou em 15 min; 1.000/5.000 blocos não foram executados. Nenhuma perda foi observada.
- A revisão independente posterior às quatro correções finais não foi concluída; a evidência final é automatizada.
- Produção e código local em 10.14. Limite suportado: 256 blocos; acima disso a importação é rejeitada. Falta homologação autenticada da 10.14 e dispositivo físico.

## Próximo passo

Executar o cenário destrutivo de exclusão/importação da Reta Final com backup e dados reais, além do dispositivo físico. Relatório completo: `docs/reports/2026-12-01-v1-sync-ui-stability.md`. Rollback: `git revert --no-edit 5d9b6637..HEAD`.

## Release A de proteção Spark

Worktree isolado em C:/Users/slvma/.codex/worktrees/release-a-spark/estudo-organizado, HEAD 1e2a0b7c, sem commit. O diff com fontes e testes tem SHA-256 98ec5bb3efe0a55668c5a7276257d57cab0968e6677f1356e93815345294576a. O estado dos arquivos de fonte, testes unitários e helpers confere com o snapshot verificado, com normalização de fim de linha.

- Unitários do snapshot: 3.271 PASS em 193 arquivos.
- Proteção Spark, multiaba e operação offline: 13 E2E PASS.
- Reta Final legada: 8 E2E PASS. Substituição de 128 blocos no Emulator: PASS, 774 ACK, zero resíduos ativos de A, fila vazia e 128 blocos em reload e segundo cliente.
- Atualização PWA 10.14 para 10.15 com corte imediato e IndexedDB sintético preservado: PASS.
- Regressão completa da Release A: rodada de 209 cenários em andamento, sessão 86165. Revisão independente da Release A ainda sem parecer.
- Integração condicionada à regressão e ao parecer. O destino configurado é o Worker estudo-organizado. A disponibilidade do Wrangler e o acesso à conta ainda precisam ser verificados antes de deploy.
- Evidências no checkout principal em C:/Projetos/estudo-organizado/output/v1-master-ii. A Release B continua no checkout principal.

### Validação após a revisão independente

- A revisão identificou dois P1. O worker mantém o erro de permissão de um par e interrompe a drenagem sem retirar os itens da fila. O leitor preserva uma edição de ciclo posterior à revisão de remoção. Ambos têm testes unitários de regressão.
- Snapshot anterior à correção: Chromium 209/209 PASS. Worktree corrigido: 3.273/3.273 unitários PASS em 193 arquivos. Chromium com Auth e Firestore Emulator em execução em output/e2e-release-a-reviewed.log.
- PWA do worktree corrigido: atualização 10.14 → 10.15, recarga sem servidor HTTP 200, IndexedDB sintético preservado, cache 10.15 com 208 entradas e módulo de quota disponível. Wrangler 4.170.0 em dry-run: PASS, 245 arquivos de assets.
- O Wrangler não tem autenticação Cloudflare disponível nesta sessão para listar deployments. A referência de rollback é o deployment seguro 92c07d55-cbfb-47b4-b337-7328f402d997, com a correção P0 da 10.14.
- Próxima ação: concluir a regressão no worktree, conferir o parecer sobre os P1, validar o destino Git e integrar após os gates. Publicação depende de sessão Cloudflare autorizada.

### Segundo P1 e gates finais

- Em 03/12, o revisor confirmou a correção do worker para erro de permissão e encontrou o caminho de listener que ainda não comparava os timestamps. O listener agora preserva a edição normal mais recente com o timestamp de planejamento lido junto do estado local. As revisões comuns não adicionam leitura de IndexedDB. O bootstrap conserva o timestamp remoto no metadado ao instalar baseline.
- A regressão do worktree anterior a essa correção terminou com 209/209 Chromium. Na correção final, 3.275 unitários PASS e 44 testes no Emulator PASS. O teste da migração antes esperava o documento nulo que a 10.14 já omite. O teste agora verifica também que o documento está ausente.
- O rollback sintético de código 10.15 → 10.16 (correções PWA preservadas e lógica da 10.14) passou com cache 10.16, recarga offline HTTP 200 e IndexedDB sintético intacto. A versão de rollback é apenas um ensaio.
- A revalidação integral do Chromium sobre o código final está em execução em output/e2e-release-a-final.log. O remoto main foi confirmado em 1e2a0b7c antes da integração. Sem alteração da V2 ou uso de dados reais nesses testes.

- Gates da Release A concluídos no snapshot final: unitários 3.275/3.275, Security Rules locais 44/44, Chromium 209/209 em 11,2 min, PWA e rollback sintético PASS, lint com zero erros, verificação do diff PASS. A revisão independente confirmou ambos os P1 corrigidos. O Prettier global sinaliza 212 arquivos, incluindo divergências preexistentes.
- O repositório possui Workers Builds conectado ao Worker estudo-organizado. O check passou em db308861 e falhou no commit de documentação 1e2a0b7c. Após o push da Release A, a publicação será acompanhada pelo check e pela versão servida publicamente.

## Candidata 10.16 — agrupamento compatível

A versão 10.15 de proteção Spark foi publicada pela main no commit 5d91d747, Workers Builds b7571c10-468c-4f60-842e-17a16ca1dffb. A candidata 10.16 parte desse commit e mantém o formato de documentos remoto. O agrupamento claim até quatro cabeças contíguas da mesma coleção e executa o CAS por entidade com recibos individuais. A revisão por ponteiro continua isolada no checkout principal.

- Benchmarks concluidos em Chromium e Firebase Emulator (tempo de sync, BatchGet, commits): 128 blocos, 190,615 s / 2.366 / 407 na 10.15 e 165,512 s / 1.994 / 221 na candidata. 256 blocos, 454,047 s / 4.700 / 806 na 10.15 e 331,933 s / 3.960 / 436 na candidata. Escritas solicitadas iguais para o mesmo volume. Sem resíduos de A, com fila vazia e dois leitores convergentes. As rodadas coincidiram parcialmente com outras suítes.
- Revisão independente sem P0/P1. Vitest direcionado 97/97 e Emulator 49/49, incluindo leitura interrompida antes do commit, perda de recibo após o commit, conflito parcial, isolamento da geração e idempotência. Rodada ampla anterior ao bump: 207 PASS, duas falhas de interface e 4/4 em reteste. A regressão Chromium de 209 casos da 10.16 está na sessão 87589, output/e2e-group-1016-full.log.
- PASS: atualização offline 10.15 → 10.16, rollback sintético 10.16 → 10.17 com lógica 10.15, recuperação de quatro operações em voo pela 10.15, dry-run Wrangler e validação de versão. O rollback 10.17 é uma simulação.
- Próxima ação: recolher os logs finais, atualizar os hashes do pacote e validar main antes de qualquer integração. Permanecem pendentes a homologação autenticada, o aparelho físico e as métricas oficiais.

- Fechamento local da 10.16: 3.278/3.278 unitários e 49/49 no Emulator. A rodada Chromium principal teve 208/209. A falha navegou enquanto o boot ainda carregava a tela inicial. As duas suítes de interface passaram 18/18 após aguardar a primeira renderização, com as asserções originais. Lint sem erros, com 3.112 avisos; check de versão, diff e dry-run Wrangler passaram. A revisão independente da variante paralela não encontrou P0/P1.
