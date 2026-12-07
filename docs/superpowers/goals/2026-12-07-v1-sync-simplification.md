# GOAL definitivo — Estudo Organizado V1: Simplificação da sincronização

**ID:** `V1_SYNC_SIMPLIFICATION` · **GOAL v1.0** · **Data:** 07/12/2026

**Estado documental:** D01–D12 aprovadas; SPEC v1.0 aprovada integralmente; Writing Plans v1.0 aprovado integralmente. Implementação ainda não iniciada. G4 não concedido.

> **Instrução ao Codex:** leia integralmente a SPEC e o Writing Plans que acompanham este GOAL. Use Superpowers para executar T00–T14 autonomamente em ambiente local/isolado, entregar o dossiê G4 e parar. T15–T18 são a continuação já planejada, mas sua execução de produção depende de autorização humana específica posterior, vinculada ao dossiê efetivamente validado. Não interprete o envio deste GOAL como autorização para realizar o corte real.

## 1. Missão e definição de sucesso

O Estudo Organizado deve voltar a ser uma ferramenta de estudo, não um projeto permanente de manutenção. Substitua responsabilidades redundantes da replicação própria por recursos do SDK oficial do Firestore, tomando o MyBacklogV2 como referência interna de simplicidade, sem copiar seu esquema de jogos ou presumir que suas garantias offline sejam equivalentes.

Entregue uma V1 que abre, permite estudar, salva, sincroniza entre dispositivos e funciona com dados locais disponíveis durante falhas de rede. A interface deve permanecer estável e responsiva durante todo o processo. O usuário não deve precisar abrir DevTools, limpar cache, escolher gerações, resolver problemas técnicos rotineiros ou acionar sincronização após cada edição. Preserve os dois botões manuais e a recuperação independente. Não prometa ausência absoluta de bugs, nem confunda cache com backup.

Este GOAL substitui os GOALs anteriores naquilo que conflita com a simplificação aprovada. Não reabra objetivos antigos de escalabilidade, redesign, coalescência, checkpoints ou otimização especulativa como projetos paralelos. Preserve correções úteis, dados e garantias do domínio. A redução de complexidade precisa ser estrutural e demonstrável, não meramente visual.

## 2. Documentos vinculantes e aprovação

Leia os três Markdown do pacote, valide `SHA256SUMS.txt` e preserve os dois documentos aprovados byte a byte:

- `ESTUDO-ORGANIZADO-V1-SPEC-SIMPLIFICACAO-v1.0.md` — SPEC, D01–D12, invariantes I1–I8, G0–G7, A01–A20.
- `ESTUDO-ORGANIZADO-V1-WRITING-PLANS-SIMPLIFICACAO-v1.0.md` — plano executável com 6 fases P0–P5, 19 tarefas T00–T18, contratos, caminhos, testes, comandos e dependências.
- Este GOAL — autoridade operacional, critérios de interrupção, entrega e retomada.

Registro de aprovação posterior aos arquivos originais, 07/12/2026: brainstorming D01–D12 aprovado sem ressalvas; SPEC v1.0 aprovada integralmente, sem observações; Writing Plans v1.0 aprovado integralmente, sem observações. O status histórico `SPEC_PENDING_APPROVAL` ou `PLAN_PENDING_APPROVAL` nos arquivos preservados não invalida essas aprovações posteriores. Não edite retroativamente os documentos para atualizar status; registre a aprovação neste GOAL e no registro de execução.

A SPEC governa requisitos de produto e segurança; o plano governa detalhes técnicos, interfaces e testes; este GOAL governa execução e autorização. Em caso de dúvida ou conflito, prevalece a interpretação que preserve os dados e o gate humano. Ajustes locais de baixo risco e equivalentes ao plano são permitidos, com justificativa e testes; divergência material de arquitetura, custo, escopo ou segurança requer decisão específica. Não invente requisitos adicionais para justificar um novo projeto.

Destinos documentais previstos no workspace, quando autorizado a executar: `docs/superpowers/specs/2026-12-07-v1-sync-simplification-design.md`, `docs/superpowers/plans/2026-12-07-v1-sync-simplification.md` e, se não houver equivalente vigente, `docs/superpowers/goals/2026-12-07-v1-sync-simplification.md`. Reaproveite documentação existente e atualize `.ai/CURRENT.md` ou registro equivalente. Não multiplique cópias redundantes no Git.

## 3. Contexto e preflight obrigatório

- V1: `matheussilva421/estudo-organizado`; workspace esperado `C:\Projetos\estudo-organizado`; produção `https://estudo-organizado.matheussilva421.workers.dev/`.
- GitHub consultado em 07/12/2026: main `0b50d74bc1bb3eade28019d3d78d8cc447f7de7a`, commit `fix(store): preserve the last debounced change on unload`; referência 10.21. Zero PRs abertos e quatro branches remotas: `main`, `v2` (`7319faea783d3dab3120ce6cb6a56ce5faae8a8d`), `docs/superpowers-estudo-organizado-v2-design` (`2a2736ccd6a1e75557107dcb3ebce65436b374bc`), `docs/superpowers-estudo-organizado-v2-f0-plan` (`cfe4a25baf41dddc6c201f24b32693ae277fd855`). Preservar todas; não assumir que o estado não mudou.
- MyBacklogV2: `matheussilva421/MyBacklogV2`, árvore observada `f00649d50c3a0914056d375ad161ff0a5d547ca6`, referência somente leitura. V2, incluindo repositório/workspace separado, fora do escopo.
- V1 já inicializa `persistentLocalCache` e `persistentMultipleTabManager` em `src/js/firebase/firebase-client.js`. Aproveite o singleton; não habilite outra instância/fila. Firebase declarado `^12.12.1`; versão efetiva pelo lockfile. SDK, esbuild, Vitest, Playwright, Firebase/Auth Emulator existentes.
- Hosting Cloudflare (`wrangler.jsonc`, `worker/index.js`) não equivale ao backend de backup (`scripts/cloudflare-worker.js`, `ESTUDO_KV`). Confirme configuração efetiva, disponibilidade e identidade de cada serviço sem revelar credenciais. Não crie infraestrutura remota para compensar falta de acesso.
- Incidentes conhecidos: substituição da Reta Final, conflitos/tombstones/baseline, reload durante debounce, piscadas e engasgos. A contagem de requests e a inspeção estática do SW não comprovam causa dos engasgos em runtime.

Execute T00 antes de mudanças: inventarie Git local/remoto, HEAD, árvore suja, commits exclusivos, branches, PRs, worktrees, proteções, versão/deploy, SDK/CLI, dispositivos conhecidos, UID/geração, configuração Firestore e Cloudflare, pendências, backups e limites. Fetch sem merge automático; preserve trabalho sujo/untracked e crie backup Git recuperável. Nunca confunda backup Git com backup acadêmico. Se acesso real faltar, marque G1 específico como bloqueado; tarefas sintéticas independentes podem avançar, sem declarar G1 aprovado nem preparar corte fictício.

## 4. Autoridade de execução e limites

### Bloco A — autorizado quando o usuário enviar este GOAL ao Codex para execução

Execute P0–P3 (T00–T14), incluindo leitura do projeto, backups locais seguros e exportações read-only autorizadas, pesquisa técnica dirigida, testes sintéticos, implementação local, configuração de harness, alterações candidatas locais de Rules/Worker, protótipos, commits locais, revisão e documentação. Use dados reais somente para leitura/exportação protegida quando houver acesso e autorização pertinentes. Snapshots privados não podem sair do ambiente autorizado; testes destrutivos e conversão experimental usam fixtures sintéticas ou sanitizadas autorizadas, sem backend real. A versão publicada deve permanecer inalterada.

Nenhum push do candidato, deploy, publicação de Rules/índices, criação de namespace real, staging remoto, mudança de autoridade, migração de dados reais, alteração de backup remoto ou ativação de protocolo novo antes de G4. A autorização anterior de releases/hotfixes não se estende a esta migração. Não use credenciais administrativas, Admin SDK, CLI ou tokens como atalho para contornar Rules ou gates. Não faça testes de escrita na produção disfarçados de verificação.

### Bloco B — somente após G4 expresso e específico

T15–T18 serão retomadas após a autorização dos comandos, alvos, janela, riscos e rollback do dossiê, com os gates G5–G7. A aprovação deve indicar o SHA candidato e as ações de infraestrutura/dados/Rules/push/deploy efetivamente permitidas. Mudança material de SHA, esquema, configuração, risco ou dispositivos exige revalidação e, quando alterar o escopo aprovado, nova autorização específica. Não prossiga por silêncio, timeout, resposta vaga ou GOAL genérico.

### Proibições permanentes

- Firebase Spark e Cloudflare Free exclusivamente (`FIRESTORE_SPARK_ONLY`, `CLOUDFLARE_FREE_ONLY`); sem billing, Blaze, TTL/PITR/backups gerenciados pagos ou contratação de novos serviços.
- Sem V3, alterações na V2/MyBacklogV2, redesign, novas funcionalidades, novo framework de replicação ou dual-write permanente.
- Sem limpeza de IndexedDB/localStorage/cache/outbox como correção, reset de geração para mascarar conflito, descarte de pendências, remoção de tombstones/recibos/revisões reais ou restauração de snapshot antigo sobre dados novos.
- Sem force push, reset destrutivo, eliminação de commits/branches exclusivos, enfraquecimento de segurança ou novas Actions/CI/CD. Remoção de dados remotos legados exige autorização separada mesmo depois de G4/G7 e não é necessária para encerrar.
- Sem segredos em bundle, logs, Git, ZIP de revisão, fixtures ou saída de comandos. Não reutilizar perfil pessoal em harness destrutivo.

## 5. Contrato técnico e de experiência (D01–D12)

Firestore é a autoridade dos dados confirmados; cache/projeção podem conter alterações locais mais novas. Um único escritor por entidade/geração, um único replicador automático, comandos explícitos por entidade, patches de campos, ID estável por intenção, listeners incrementais. Nenhuma escrita por render, hidratação, listener ou metadado sem intenção. Cache desconhecido não equivale a coleção vazia; cache frio offline não permite inventar dados. Não substituir todas as coleções a cada ação.

Preserve semântica por domínio: campos independentes não se sobrescrevem; mesmo campo tem política explícita e recuperação; histórico/sessões não duplicam; patch de registro excluído não ressuscita; importação inválida não apaga planejamento. Escritas rejeitadas/ACK ambíguo devem deixar intenção recuperável de forma durável quando exigido, sem scheduler de replay ou segunda fila automática. Transação dependente de leitura remota não funciona offline; proteja ação específica sem sacrificar jornadas essenciais. Não declarar durabilidade só por snapshot otimista ou promessa ainda pendente. Isolamento de UID e callbacks tardios obrigatório.

UI: conservar layout e funções V1. Quatro estados exatamente: **Tudo sincronizado**, **Sincronizando**, **Salvo neste dispositivo**, **Atenção necessária**. Estado derivado de completude, durabilidade, metadados (`fromCache`, `hasPendingWrites`), ACK e erro. Sem falso verde, spinner infinito, render global por status, piscadas, perda de foco/texto/modal/scroll ou reset de cronômetro. Avançado concentra diagnóstico técnico.

**Sincronizar Firestore:** mesmo SDK, um clique deduplicado, confirmação de writes existentes e leitura relevante quando necessária; limite visual de 15 segundos conforme plano, sem cancelar writes persistidos. Timeout/offline = pendente ou indisponível, não sucesso/falha definitiva. Novas edições durante espera não estão cobertas automaticamente pelo ACK inicial. Nunca reenvio integral nem alternância compulsória de rede.

**Sincronizar Cloudflare:** backup manual independente, snapshot consistente completo, manifesto/escopo/ID/hash, indicação de pendências não confirmadas, autenticação/TLS e integridade. Nunca pull/merge/restauração automática, nunca promover KV a primário. KV tem consistência eventual; get+put não é CAS. Preferir snapshots imutáveis identificados, manter cópia anterior, distinguir envio aceito de leitura verificada. Se contrato de chave única ou token não garantir segurança, bloquear sobrescrita e manter JSON, preparando adequação sob G4. Restauração é outra ação, com prévia, backup prévio e confirmação. JSON e Drive existentes preservados, não terceiro replicador automático.

Reta Final: manter limite efetivamente suportado, formatos e planos maiores preexistentes; ampliar acima de 256 não é obrigação. Validação antes de mutação em replace explícito; delete A seguido de import B são ações independentes. Preservar histórico, eventos, blocos e relações. Batch quando suficiente; publicação lógica segura se múltiplos lotes forem necessários. Não introduzir revisão universal ou protocolo novo para toda entidade.

## 6. Método Superpowers e execução por tarefa

Use `superpowers:subagent-driven-development` quando disponível (coordenação central, tarefas dependentes em ordem, revisão de spec e código) ou `superpowers:executing-plans` quando não houver subagentes. Aplique `test-driven-development`, `systematic-debugging`, `requesting-code-review`, `receiving-code-review`, `verification-before-completion` e `finishing-a-development-branch` quando pertinentes; consulte skills instaladas. Use isolamento temporário conforme `using-git-worktrees` se necessário; não criar branch permanente nem outro repositório. Não fingir uso de ferramenta indisponível.

Leia o checklist exato de cada T no plano; seus caminhos, assinaturas e casos RED são vinculantes. Para tarefa funcional: reproduzir/RED legítimo → implementação mínima → GREEN → teste de integração/jornada → review → commit pequeno ou agrupado justificado. Para inventário, benchmark, gate ou homologação use caracterização e evidência, sem RED artificial. Registre SHA, ambiente, fixture, comando, resultado, skipped e dependências. Só avance quando as dependências aplicáveis estiverem atendidas; tarefas independentes seguras podem avançar sob bloqueio externo. Não delegue edições simultâneas dos mesmos arquivos. Não reexecute suítes completas a cada detalhe; regressão de impacto durante tarefas, integral no marco T14 e final conforme T18.

Testes destrutivos: guard `demo-*`, loopback, UIDs sintéticos, Auth/Firestore Emulator e transporte de backup local. Bloqueie endpoints reais, incluindo SW/Auth/backup; confirme hosts (Auth 9099, Firestore 8085 conforme `firebase.json`, fallback legado 9097 não é autoridade). Perfil persistente isolado para teste de fechamento/reabertura; não provar durabilidade com perfil efêmero. Playwright padrão bloqueia SW: config dedicada `playwright.simple-pwa.config.js` com SW permitido, origem sintética e cache de duas versões. Não enfraquecer CSP/COOP em produção para facilitar testes.

Comandos de referência do plano (confirmar no HEAD e criar os arquivos previstos antes de executar): `npm run test:unit -- <arquivo>`, `npm run test:rules -- <arquivo>` com Emulator isolado, `npm run test:e2e:release -- <arquivo>`, `npm run build:firebase`, `npm run bump:check`, `npm run lint`, `npm test`, `npm run test:rules`, `npm run test:e2e:release`, `git diff --check`; PWA: `npx playwright test --config playwright.simple-pwa.config.js tests/e2e/simple-pwa.spec.js --workers=1`. Não editar bundle minificado diretamente. Não formatar todo o repo por problemas preexistentes.

## 7. Bloco A: execução autônoma T00–T14

A tabela é um índice de execução, não substitui nenhum passo ou teste do Writing Plans. Cada linha exige evidência correspondente.

| Fase/tarefa | Entrega e condição de saída |
|---|---|
| P0 / T00 — Inventário e backup | Baseline e backupInventory, Git recuperável e snapshots locais/remotos autorizados com pendências, hashes, completude e restore isolado. G1 somente com recuperação verificada; indisponibilidade explícita. |
| P0 / T01 — Paridade e harness | Mapa de entidades, campos, IDs, relações, handlers, exclusões, capacidade, caminhos legados; A01–A20; guard de isolamento e benchmark equivalente. Separar fases A, delete A, B. |
| P1 / T02 — Sessão SDK | Singleton, Auth/UID/epoch, cache persistente e multiaba já existentes, disposal; modo simple somente no harness, cache frio desconhecido e falha de persistência sem falso salvo. |
| P1 / T03 — Repositório | Create/patch/delete/batch conforme contrato; no-op, ID estável, recuperação mínima de rejeição/ACK ambíguo, sem sender próprio, teste de commit seguido de perda de resposta. |
| P1 / T04 — Projeção | `docChanges`, completude verificável, metadata-only sem efeito de domínio, projeção por escopo, zero write por delta, dois clientes/abas. |
| P1 / T05 — Domínio | Handlers reais passam por comandos explícitos; todos os CRUDs, sessões, editais, recorrências, hábitos, revisões e estatísticas com paridade semântica. |
| P2 / T06 — Reta Final | A→delete→B, replace explícito, falha de import, limite, planos maiores existentes, concorrência, interrupção, histórico/relacionamentos e segundo cliente. Sem exposição de revisão parcial. |
| P2 / T07 — Status | Quatro estados, UX acessível, estado correto de cache/pendência/erro; zero reconstrução de tela por status. |
| P2 / T08 — Firestore manual | Mesmo mecanismo automático; dedupe, 15 s, timeout, novas escritas, quota simulada/reload, recuperação sem tempestade ou reenvio completo. |
| P2 / T09 — JSON e Drive | Snapshot completo consistente, hash, compatibilidade, export parcial rotulado, round-trip/restore isolado, pendências e ausência de credenciais. |
| P2 / T10 — Cloudflare manual | Worker de teste, backup imutável/identificável ou bloqueio seguro, concorrência KV, consistência eventual, 401/429, integridade e sem pull/merge automático. Nenhum deploy. |
| P2 / T11 — SW e prova G2 | Profiling, correções comprovadas, update seguro, assets coerentes, offline real com SW permitido, 10 min idle e comparação com baseline. G2 com prova integrada. |
| P3 / T12 — Conversão e rollback | CLI dry-run por padrão, manifestos determinísticos por entidade e hash, classificação de pendências, fixture legada 10.21, interrupções, reversão ou forward recovery preservando alterações pós-corte. |
| P3 / T13 — Fence e Rules | Rules/controle candidatos no Emulator: todos os caminhos antigos bloqueados quando novo ativo, UID, geração, maintenance, autorização adversarial, cliente antigo offline retorna, atualização SW, sem dual-write. |
| P3 / T14 — Revisão e G3 | Regressão no candidato, review pós-última alteração, prova de simplificação, matriz, dossiê G4 e parada. Não publicar experimental. |

### Metas obrigatórias de G2/G3

Mesmas fixtures e condições antes/depois: documentos lidos/escritos/excluídos, latência de persistência/convergência, listeners, reconexões, regras, bytes, long tasks e renders. Distinguir HTTP, ACKs, helpers, unidades estimadas e consumo oficial. Reconfirmar quotas oficiais de Firestore Standard (referência 50k leituras, 20k escritas, 20k exclusões/dia, 1 GiB, 10 GiB saída/mês) e Cloudflare Free/KV, inclusive limites por valor/chave e storage; nunca contratar plano pago. Simular resource-exhausted sem provocar quota real. Se Console não acessível, indicar estimativa/NOT_RUN. Não impor metas percentuais arbitrárias.

Prove zero escrita redundante em 10 minutos estabilizados, zero render global por status, nenhuma regressão material de latência/consumo, paridade A01–A19 aplicável, recuperação de rejeição/offline, segurança e um único replicador ativo no candidato. Inventariar cada mecanismo antes/depois (delegado ao SDK, domínio indispensável, recuperação read-only, desativado). Review independente focado em I1–I8, conversão, rollback, fence, cache parcial, KV concorrente e rejeição pós-reload. Se indisponível, realizar revisão técnica alternativa e explicitar a limitação. Corrigir P0/P1 comprovados; P2 só se material e proporcional; P3 não reabre escopo. Não confundir review solicitado com concluído.

## 8. G4 — parada obrigatória e dossiê de autorização

Depois de T14, NÃO executar T15, nem preparar infraestrutura de produção por meio de operações remotas. O checkpoint é um resultado válido do primeiro bloco, não falha de autonomia. Se G1–G3 não estiverem aprovados, não pedir autorização de corte como se fosse seguro: identificar bloqueio e preservar versão anterior. Caso estejam aprovados, solicitar autorização humana específica uma única vez, com dossiê suficiente para decisão informada. Não agendar retomada automática, não repetir turnos ociosos.

Produzir `ESTUDO-ORGANIZADO-V1-SYNC-SIMPLIFICATION-G4-REVIEW.zip` contendo SPEC/plano/GOAL, evidências de T00–T14, diff exato, matriz A01–A20 (A20 real ainda NOT_RUN), relatório de review e dossiê. O dossiê deve incluir:

1. Identidade do repo, SHA de origem e candidato, versão, projeto Firebase, geração/namespace de origem e destino, identidade do Worker de hosting e de backup, planos gratuitos e limites (sem tokens).
2. Inventário de dispositivos e versões, backups Git e acadêmicos restauráveis, pendências e conflitos por escopo; comprovação de completude, hashes e armazenamento protegido. Dispositivo inacessível com pendência possível exige estratégia comprovada e autorização específica, ou bloqueia corte.
3. Mapa de entidades/IDs/campos/relações/exclusões, conversão determinística e manifesto semântico; classificação de ACK, não enviado, ambíguo, conflito. Não retransmitir operação ambígua cegamente.
4. Mudanças exatas de Rules/índices/Worker/namespace e ordem proposta: manutenção, fence de todos os escritores antigos, baseline final, staging inativo, validação, ativação exclusiva, integração/deploy, verificação. Comandos e parâmetros exatos, identidades e alvos, sem segredos. Explicitar quais ações pedem autorização.
5. Prova do fence server-side em cliente antigo, versão/SW antigo e retorno offline; flag UI não basta. Prova de que o modelo novo é o caminho ativo real. Demonstrar que a autoridade não se divide em nenhuma fronteira.
6. Quotas/custos estimados e observados, janela proposta, critérios de aborto, plano de checkpoint, rollback testado, ponto de não retorno, preservação de alterações posteriores ao corte, alternativas quando downgrade incompatível.
7. Matriz de gates G0–G7, A01–A20, testes por SHA/ambiente, resultados comparativos, review e limitações. Lista fechada de ações autorizáveis; nada de autorização genérica para apagar dados ou contratar recursos.

Entregar resumo claro com caminho do ZIP, CRC/hashes validados, SHA-256 externo, estado Git local/remoto, pendências e recomendação GO/NO-GO. Classificar o checkpoint, como rótulo operacional deste GOAL, `V1_SIMPLIFICATION_G4_AWAITING_EXPLICIT_AUTHORIZATION` somente se G1–G3 aprovados; se bloqueado, usar `V1_SIMPLIFICATION_CUTOVER_BLOCKED_WITH_EVIDENCE` ou `V1_SIMPLIFICATION_PARTIAL_WITH_EVIDENCE` conforme SPEC. Não declarar release, homologação real ou freeze final.

A eventual autorização do usuário deverá identificar expressamente o dossiê/sha candidato e as ações aceitas. Sugestão de texto para a solicitação do Codex (não constitui autorização): “G4: autoriza as ações [lista concreta], no projeto/namespace/Worker [identidades], candidato [SHA], conforme dossiê [hash], janela e rollback descritos, mantendo proibições e sem exclusão remota de legado?” Se G4 não for concedido, manter versão atual e candidato local recuperável, sem publicar.

## 9. Bloco B: retomada somente após G4

### P4 / T15 — Transição real controlada (G5)

Antes de cada ação material, conferir autorização exata e estado atual comparado ao dossiê. Atualizar backups imediatamente anteriores ao corte, incluindo alterações surgidas desde G1 e todos os dispositivos relevantes. Se incompatibilidade, pendência não inventariada ou novo risco, parar a ação e reapresentar gate. Não iniciar se rollback/recuperação não estiver disponível.

Executar a ordem efetivamente aprovada: manutenção com leitura/rascunho recuperável, fence servidor contra writers antigos, baseline final, conversão idempotente em destino inativo, checkpoint por lote, validação semântica completa, ativação exclusiva e integração/publicação autorizadas conforme dossiê. Não pressupor atomicidade entre serviços. Não expor dados parciais. Conferir Rules reais e possibilidade de leitura/escrita autorizada. Em nenhum instante aceitar dois escritores ativos sobre a mesma autoridade lógica. Preservar origem e todas as pendências.

Abortar em divergência de IDs/hash/relações, escritor antigo ativo, falha de autenticação/Rules, risco de perda, quota impeditiva, backup não restaurável ou impossibilidade de rollback. Pausar e retomar somente pelo checkpoint seguro. Antes do corte, conservar a versão anterior; depois, rollback de código só quando compatível com dados/pendências novos, senão recuperação progressiva ou conversão reversa autorizada. Nunca restaurar backup pré-corte sobre alterações recentes.

Integração main-first após gates aplicáveis: push normal autorizado, verificar SHA remoto, deploy no Worker existente, verificar versionamento, index, bundle, SW, cache, HTTP e controle de autoridade. G5 só passa com versão/autoridade efetivas, equivalência, proteção de dados e recuperação comprovadas. Não apagar origem.

### P4 / T16 — Homologação real não destrutiva (G6)

Desktop autenticado e Android/tablet físico quando acessíveis. Comparar IDs e conteúdo sanitizado, não só quantidade; primeiro acesso, reload, offline/retorno, navegação, status, timer, formulários, scroll e atualização segura. Não criar, editar, excluir ou importar dados reais para fabricar teste; observar ações normais do usuário apenas quando autorizado. Botão Firestore em sessão estável sem forçar escritas reais; Cloudflare por prévia/read-only ou envio previamente autorizado e protegido. Upload/restore destrutivo em ambiente sintético. Não limpar dados para homologar.

Registrar 10 minutos de ociosidade após estabilização, zero writes redundantes e sem loops/piscadas. Distinguir tráfego normal de listener/assets. Se dispositivo, sessão ou Console indisponível, NOT_RUN explícito; concluir atividades independentes, sem chamar emulação de homologação física. Se P0/P1 encontrado, conter, proteger, corrigir somente causa comprovada sob gates, retestar. Não iniciar outro GOAL MASTER.

### P5 / T17 — Retirada do legado (G7)

Após G5/G6 aplicáveis e prova de que nenhuma pendência depende do escritor antigo, retirar rotas de startup, handlers, modos primary/shadow e replicação redundante. Provar que boot simple, botões, recovery e clientes antigos não reativam sender/worker legado. Manter leitor/exportador/recuperador quando necessário, sem escrita automática. Remover código morto apenas com dependências verificadas e rollback preservado. Se pendência exigir legado, manter recuperador inativo e declarar limitação. Nenhuma exclusão de dados remotos antigos por padrão. Se alteração funcional posterior, repetir revisão, testes, autorização e verificação de release correspondentes.

### P5 / T18 — Encerramento, Git e freeze

Revisar regressão do HEAD final, gates e matriz de aceite, evidências e diff; confirmar main/origin/main, deploy real, versão, branches, worktrees, PRs e V2. Sem Actions novas. Integrar somente trabalho validado e autorizado. Limpar apenas artefatos comprovadamente descartáveis e isolamento temporário após preservar commits exclusivos. Não reescrever histórico, não excluir branches/documentos da V2, não fechar PR exclusivo. Não publicar release só para documentação. Atualizar um registro de estado conciso.

## 10. Critérios de aceite e disciplina de encerramento

A matriz do Writing Plans e da SPEC A01–A20 é a fonte vinculante. Preencher por jornada/ambiente/commit, PASS/FAIL/NOT_RUN/BLOCKED/N/A, evidência e limitação. A01 login/cache frio; A02 offline/reopen; A03 CRUD; A04 Reta Final; A05 calendário/ciclo; A06 timer/sessão; A07 editais; A08 revisões/hábitos/banca; A09 home/organizer/dashboard/histórico; A10 multiaba/dispositivo; A11 conflitos; A12 quota/rede/rejeição; A13 Firestore manual; A14 Cloudflare manual; A15 JSON/Drive/restore; A16 migração/rollback; A17 PWA/performance; A18 idle/consumo; A19 segurança; A20 integração/produção/freeze. Todos os detalhes de cada linha permanecem os documentos aprovados.

G0: aprovações; G1: backups e precondições; G2: prova isolada; G3: conversão/fence/rollback; G4: autorização humana; G5: transição; G6: homologação; G7: legado inativo, preservação e fechamento. Não pular dependência nem promover helper/mocks a prova real. Nenhum P0/P1 comprovado em aberto na release, nenhum descarte silencioso de dados, nenhuma regressão material e redução estrutural demonstrada. A execução deve terminar quando a estabilidade comprovada for suficiente; não buscar código perfeito, quantidade de testes ou meta artificial de linhas removidas.

Se bloqueio: identificar tarefa/gate, evidência, impacto, trabalho independente seguro e ação mínima necessária. Não repetir o mesmo impedimento em múltiplos turnos. Se duas abordagens de correção falharem, revisar causa e preservar versão funcional, em vez de acumular patches. Não produzir novas specs ou GOALs sem necessidade real. Não declarar um gate como PASS sem evidência.

## 11. Pacotes de evidência e relatório obrigatório

No checkpoint G4, entregar o ZIP intermediário definido no §8. Após execução autorizada de T15–T18, entregar `ESTUDO-ORGANIZADO-V1-SYNC-SIMPLIFICATION-FINAL.zip`, contendo os três documentos aprovados/executivos, registro de decisões e autorização G4 (sanitizada), mapa de paridade e legado→alvo, matrizes A01–A20/G0–G7/T00–T18, diff integral baseline→HEAD, testes RED/GREEN/Emulator/E2E/PWA, benchmarks equivalentes, Rules/fence/segurança, manifestos de conversão sem dados privados, rollback e provas, revisão posterior às últimas mudanças materiais, inventário Git, SHA remoto, versão/deployment, homologação e limitações. Organize em poucos relatórios coerentes e evidências; não duplicar documentação no repositório. ZIP fora do Git; nenhum backup privado, segredo, UID identificável, payload acadêmico ou caches. Incluir `SHA256SUMS.txt` para todos os demais arquivos; validar CRC, hashes internos, membros, tamanho e SHA-256 externo; não inserir hash externo do ZIP dentro dele.

Relatório final em português: tarefas concluídas/bloqueadas, funcionalidades e jornadas, alterações reais, redução do caminho ativo, comportamento dos dois botões, consumo/latência antes-depois com unidades, testes e review, estado de dados/rollback, commits, SHA remoto, deploy, V2 e higiene Git, gates e pendências. Diferenciar implementado, testado, revisado, integrado, publicado e homologado.

Classificações finais da SPEC:

- `V1_SIMPLIFIED_SYNC_RELEASED_FREEZE_ACTIVE`: somente com gates aplicáveis e homologação real comprovados.
- `V1_SIMPLIFIED_SYNC_TECHNICALLY_VERIFIED_EXTERNAL_VALIDATION_PENDING`: quando trabalho técnico estiver comprovado, validação externa faltar; explicitar integração/publicação e quais ambientes faltam, sem equivaler a G4 concedido.
- `V1_SIMPLIFICATION_CUTOVER_BLOCKED_WITH_EVIDENCE`: autorização, compatibilidade ou segurança impede corte.
- `V1_SIMPLIFICATION_PARTIAL_WITH_EVIDENCE`: requisitos materiais não implementados/validados.

Depois dos gates técnicos aplicáveis, estabelecer `DEVELOPMENT_FREEZE = ACTIVE`, conforme SPEC, sem homologação fictícia. Recomendar sete dias de utilização normal; não exigir que Codex permaneça em execução, não iniciar automação, nem novo GOAL. Reabrir apenas por defeito material observado, risco de segurança ou consumo excessivo demonstrado. G4 pendente não é encerramento final do projeto.

## 12. Instrução de início e retomada

Comece pelo T00. Execute T00–T14 em sequência de dependências, com autonomia para decisões rotineiras previstas. Utilize exatamente os contratos e testes do plano. Não construa outro replicador. Não altere produção. Ao completar G3, entregue o dossiê/ZIP G4 e pare antes de T15. Se bloqueado, preserve o trabalho e reporte evidência; conclua atividades independentes permitidas. Quando o usuário conceder G4 de forma específica, releia o dossiê e confirme estado real antes de retomar T15, T16, T17 e T18. Não execute ação fora do escopo daquela autorização.

O resultado pretendido é uma única sincronização automática, dois botões manuais, backups independentes, todos os dados e funcionalidades preservados e o usuário livre para estudar.
