# Estudo Organizado V1 — Simplificação definitiva da sincronização

**SPEC v1.0 — 07/12/2026**  
**ID:** `V1_SYNC_SIMPLIFICATION`  
**Estado:** `BRAINSTORMING_APPROVED / SPEC_PENDING_APPROVAL`  
**Metodologia:** Superpowers — brainstorming concluído; aprovação desta SPEC precede Writing Plans; implementação depende de plano/GOAL autorizado.  
**Escopo:** V1 exclusivamente. Esta SPEC não autoriza execução, push, deploy, migração real nem alteração de regras remotas.

## 1. Intenção e resultado

O Estudo Organizado é uma ferramenta de estudo pessoal, não um projeto permanente de engenharia de replicação. O usuário confirmou que deseja a menor fricção possível e dois controles manuais de recuperação, Firestore e Cloudflare. O modelo deve se aproximar da experiência satisfatória do MyBacklogV2: ações diretas, atualizações incrementais e sincronização discreta. O sucesso é estudar no computador e no Android/tablet sem lidar com conflitos técnicos, piscadas, loops, manutenção manual ou perda de dados.

A mudança substitui responsabilidades redundantes do motor próprio por recursos do SDK oficial do Firestore; não constitui uma reescrita do produto. Preservar a interface, regras de negócio, funcionalidades, formatos de importação/exportação, dados e capacidade já suportada. Não criar V3, novos serviços pagos, novo frontend, novo motor de replicação ou melhorias alheias à simplificação.

## 2. Base conhecida e referências internas

- V1: `matheussilva421/estudo-organizado`, workspace esperado `C:\Projetos\estudo-organizado`, main `0b50d74bc1bb3eade28019d3d78d8cc447f7de7a` na última consulta de 07/12, versão 10.21 no código e nas capturas; URL `https://estudo-organizado.matheussilva421.workers.dev/`. O estado local, deploy e configuração efetiva deverão ser confirmados no preflight.
- V2: preservar a branch `v2` (último SHA conhecido `7319faea783d3dab3120ce6cb6a56ce5faae8a8d`), demais branches de documentação e o workspace/repositório separado da V2, sem modificações.
- Referência read-only: `matheussilva421/MyBacklogV2`, árvore Git observada `f00649d50c3a0914056d375ad161ff0a5d547ca6`. Código principal em `mybacklog-app/src/` (não confundir com cópia `_codex-workspace`). `repositories/firestoreRepository.ts` usa operações por documento e listeners; `context/AppContext.tsx` separa estado de sync e estado de negócio; `services/syncService.ts` declara Firestore como fonte de verdade autenticada e fila em memória; `lib/firebase.ts` usa `getFirestore(app)` sem ativação explícita de persistência nesse módulo. Aproveitar padrões, não copiar garantias que o outro aplicativo não demonstrou.
- V1: `src/js/sync/v1-next/`, `src/js/store/indexeddb.js`, `src/js/store/reta-final-commit.js`, `src/js/sync/sync-center.js`, `src/js/views/config/sync-center.js`, `src/sw.js`, `src/js/sw-register.js`, `firestore.rules`, `wrangler.jsonc`, `worker/index.js`, `scripts/cloudflare-worker.js`. A lista é orientativa; rastrear todos os consumidores e handlers reais.
- O `wrangler.jsonc` inspecionado configura o Worker da aplicação e binding ASSETS, sem binding KV. O script separado de backup usa `ESTUDO_KV` e token. A interface já tem ações manuais para Firestore e Cloudflare. Não confundir hospedagem do frontend com backend de backup; confirmar URL, namespace, autenticação, contrato e disponibilidade reais antes de usar.
- Incidentes: exclusão/importação da Reta Final, conflitos fantasma, reconstrução de baseline, perda durante debounce/reload, piscadas, engasgos. Relatório consolidado da 10.21 reportou convergência desktop/Android, mas não garante ausência de regressões. DevTools com Update on reload e SW que precacheia 208 recursos e revalida JS/CSS são evidências estáticas/capturas, não perfil causal de CPU.

## 3. Registro das decisões aprovadas

| ID | Decisão | Contrato derivado |
|---|---|---|
| D01 | Firestore-first com persistência offline nativa | Um SDK/uma autoridade remota; gravações por entidade; fila nativa como caminho normal. |
| D02 | Cloudflare KV como backup/recuperação independente | Manual, sem replicação bidirecional contínua nem promoção automática a primário. |
| D03 | Indicador único, quatro estados | Sem jargão técnico no fluxo diário; estados verdadeiros. |
| D04 | Dois botões manuais | Firestore confirma pendências/atualizações; Cloudflare envia backup consistente, restaurar é ação distinta. |
| D05 | Redução progressiva do motor próprio | Substituir responsabilidades mediante prova, não apagar proteções. |
| D06 | Planos gratuitos | FIRESTORE_SPARK_ONLY e CLOUDFLARE_FREE_ONLY; nenhum billing. |
| D07 | Migração segura, reversível e sem perda | Backup, conversão, verificação, exclusividade de escrita, gate humano e recuperação. |
| D08 | Performance inspirada no MyBacklogV2 | Deltas, writes explícitos, carregamento sob demanda e sync desacoplado da UI. |
| D09 | Todas as funcionalidades V1 | Inventário e equivalência funcional por jornada, sem regressão de capacidade. |
| D10 | V2 preservada | Nenhuma alteração de código, configuração ou dados da V2. |
| D11 | Backup JSON independente | Exportação e restauração validadas, inclusive offline quando os dados estiverem completos. |
| D12 | Congelamento após homologação real | Encerramento após gates, uso normal por sete dias; sem novo GOAL de otimização automática. |

### Alternativas avaliadas

A — manter o local-first próprio: mantém garantias atuais, mas preserva a superfície de falhas que motivou esta iniciativa. B — cloud-first simples, sem persistência durável: menor complexidade, porém não atende ao uso offline após recarga. C — Firestore-first com persistência nativa: escolhido, preserva experiência offline para dados disponíveis e reduz responsabilidades próprias. D — snapshots completos como sincronização primária: rejeitado por sobrescritas, limites de documento e amplificação; snapshots são adequados ao backup manual.

## 4. Arquitetura-alvo e invariantes

```
Interface V1 -> comandos/repositórios de domínio -> Firebase SDK
                         ^                          |
                         |                      cache persistente
                         +------ listeners/deltas --+---- Firestore Spark

Estado acadêmico consistente -> exportador -> JSON local
                             -> botão manual -> Worker/KV de backup
```

Firestore é a autoridade canônica dos dados confirmados. O estado local é a projeção utilizável, inclusive escritas otimistas ainda não confirmadas. Não é correto dizer que o servidor sempre tem a versão mais recente enquanto há pendências offline. O cache de trabalho não é backup permanente. Uma única instância lógica do SDK por contexto de aplicação, inicializada antes de outros consumidores, com persistência web e suporte multiaba (`initializeFirestore`, `persistentLocalCache`, `persistentMultipleTabManager` ou API equivalente compatível com a versão instalada). Não adicionar biblioteca de replicação completa.

Invariantes: (I1) uma via de escrita ativa por entidade/geração; (I2) ID estável por intenção, não por tentativa; (I3) nenhuma gravação gerada por listener, renderização, hidratação ou metadado sem intenção real; (I4) nenhuma indicação de salvamento/ACK sem evidência; (I5) isolamento UID/projeto; (I6) nenhuma perda silenciosa de pendência, conflito ou exclusão; (I7) dados locais e backups antigos permanecem recuperáveis; (I8) nenhuma alteração destrutiva em produção sem gate específico.

### 4.1 Modelo de dados e operações

Reutilizar esquema/IDs existentes onde seguro. Mapear entidade, campo, relação, invariantes, semântica de delete, histórico e fonte da informação. Preferir documentos por entidade, patches de campos alterados, IDs determinísticos/estáveis para criação repetida, batches para unidades coerentes e listeners com aplicação incremental de `docChanges()`. Não importar o esquema de jogos do MyBacklog. Não usar `getDocs` global após cada edição, serializar todo o banco em um único documento, propagar campos de UI/metadados exclusivamente locais ou recriar eventos derivados a cada abertura.

Last-write-wins não é uma política universal de domínio. Definir por classe: campos independentes (patches), edição concorrente do mesmo campo (regra explícita e previsível), sessões/históricos (identidade estável e preservação), exclusão versus edição de cliente antigo (não ressuscitar), importação/substituição (invariantes e unidade lógica). Operações que exigem leitura transacional do servidor devem ser identificadas como online-only ou ganhar representação segura offline, sem fingir commit. Não reintroduzir CAS/recibo/lock customizado indiscriminadamente. Se necessário manter um mecanismo de negócio estreito, justificar por cenário e teste.

Reta Final: distinguir substituir atomicamente um planejamento de excluir A e depois importar B como ações independentes. Validar B antes de alterar A numa substituição explícita; numa exclusão independente já confirmada, falha de B não restaura A automaticamente. Garantir blocos, eventos, associações e histórico coerentes. Usar batch quando couber nos limites; se houver múltiplos lotes, definir uma publicação lógica segura (reutilizar revisão de domínio apenas se necessária), sem apresentar um plano parcial como completo. Não diminuir a capacidade suportada na baseline. Ampliação acima de 256 blocos não é objetivo obrigatório; validar limite real no preflight e preservar planos existentes maiores.

### 4.2 Offline e falhas

Dados já carregados devem permanecer disponíveis offline, com edição local quando suportada. Cache frio sem rede: informar indisponibilidade de dados nunca baixados, jamais interpretar coleção desconhecida como vazia ou enviar exclusões por isso. Verificar carga inicial completa do conjunto acadêmico essencial para uso offline e política de retenção/evicção. Testar Android/PWA, múltiplas abas, reload, fechamento e reabertura. Cache persistente pode falhar por navegador, quota local ou política de armazenamento: não apresentar memória volátil como durável. Informar claramente, manter dados legados recuperáveis e oferecer exportação; bloquear transição se não houver proteção equivalente. Solicitar persistência do navegador quando aplicável, sem prometer imunidade a limpeza/evicção do navegador. Não limpar cache/IndexedDB como reparo padrão.

Erros de rede/quota: delegar reconnect/backoff ao SDK, evitar camada paralela de retry e chamadas ilimitadas. Qualquer pausa necessária deve ser pequena, comprovada, coordenada com o SDK e preservar pendências. Não depender de relógio fixo de renovação de quota. `resource-exhausted` não significa necessariamente quota diária. Permissão negada ou validação rejeitada deve deixar alteração recuperável e apresentar ação compreensível; não descartar intenção silenciosamente se o SDK rejeitar/reverter uma escrita otimista. Definir proteção mínima de domínio ou rascunho recuperável apenas quando necessária, sem criar outro replicador. Login/logout/troca de UID: impedir vazamento de cache ou replay para conta errada, não limpar pendências sem decisão informada.

## 5. Contrato de experiência

O usuário abre, estuda, edita e fecha. Não precisa selecionar primary/shadow, limpar cache, interpretar gerações ou iniciar sync a cada ação. Indicador global, discreto e estável, separado do conteúdo:

| Estado | Condição | Mensagem |
|---|---|---|
| Tudo sincronizado | Conjunto relevante carregado/confirmado pelo servidor, sem writes pendentes relevantes nem erro/conflito bloqueante | Dados atualizados na nuvem |
| Sincronizando | Há trabalho real de envio/recepção em progresso | Continue utilizando normalmente |
| Salvo neste dispositivo | Dados duravelmente persistidos, mas não confirmados/atualizados na nuvem | Aguardando conexão ou disponibilidade |
| Atenção necessária | Falha durável, persistência não disponível, conflito que exige ação ou rejeição | Explicação curta e ação de recuperação |

Inicialização ainda não confirmada não equivale a vazio ou sincronizado. Se a persistência falhar, não usar o texto “salvo neste dispositivo”. Usar metadados de snapshots (`fromCache`, `hasPendingWrites`), confirmação de writes, escopo de consultas inicializadas e erros; `hasPendingWrites=false` sozinho não comprova atualidade do servidor. Não renderizar tela inteira por mudança de status. Avançado: detalhes técnicos, backup/restauração, logs sanitizados, sem telemetria remota adicional. Acessibilidade: teclado, foco, feedback por texto, sem depender só de cor.

### 5.1 Botão “Sincronizar Firestore”

Mesmo mecanismo automático; não motor alternativo. Reutilizar ação existente se compatível. Em clique: validar sessão/UID e estado; deduplicar cliques concorrentes; solicitar confirmação das escritas pendentes (ex. `waitForPendingWrites` compatível com SDK) e atualização do escopo necessário quando apropriado; verificar metadados/erros e apresentar resultado. Espera da interface limitada e cancelável, sem cancelar ou excluir writes duráveis; timeout significa “ainda pendente”, não falha definitiva nem sucesso. Offline: informar e preservar. Não alternar `disableNetwork`/`enableNetwork` por padrão, reinstalar listeners, reenviar banco inteiro, ignorar quota ou criar uma segunda fila. Se novas edições surgirem durante espera, não atribuir confirmação delas ao lote anterior. Nunca apagar ou sobrescrever dados locais para forçar sync.

### 5.2 Botão “Sincronizar Cloudflare”

Acesso no menu do indicador e configurações, texto auxiliar “Backup independente”. Operação é envio de snapshot consistente, não merge bidirecional automático. Exportar estado acadêmico completo conhecido + manifesto de escopo/completude, versão de esquema, identificador de backup, data, hash de conteúdo e indicação de pendências não confirmadas pelo Firestore. Se cache parcial ou desconhecido, não substituir backup válido; oferecer exportação parcial explicitamente rotulada apenas quando segura. Não incluir tokens, credenciais ou caches irrelevantes. Verificar capacidade/limites/credenciais do Worker de backup. Autenticação e TLS; não incorporar segredo global em bundle público ou registrar token. Proteger acesso à conta/namespace correto.

O KV é eventualmente consistente: o preflight de metadados existente não é CAS atômico. Proteger contra concorrência e perda da última cópia: preferir snapshots imutáveis identificados por ID/hash, preservar backup anterior e verificar integridade; se o contrato atual de chave única não puder garantir isso, bloquear sobrescrita insegura e manter JSON local até adequação autorizada. Não introduzir serviço pago nem declarar write/read imediato como garantia global. Deduplicar cliques, respeitar cotas e rate limit; feedback diferenciar envio confirmado, verificação pendente, divergência e erro. A restauração é ação separada com prévia, comparação, backup local prévio e confirmação; nunca ocorre como efeito de clicar em sincronizar. Não alternar primário para Cloudflare automaticamente.

### 5.3 Backup JSON

Preservar contrato de exportação/importação existente e compatibilidade com arquivos antigos. Backup verificável, versionado e restaurável em ambiente isolado; incluir dados acadêmicos, configurações de domínio, histórico, IDs e relações e preservar pendências necessárias à recuperação (envelope separado e protegido se exigido). Não exportar tokens. Testar round-trip sem alterações semânticas. Backup não é simples cópia de cache possivelmente incompleto. Manter cópias independentes da nuvem; backup de Git não equivale a backup de dados.

## 6. Desativação do legado e migração

Não remover módulos por contagem de linhas. Inventariar responsabilidades e classificar cada uma em SDK, regra de negócio indispensável, recuperação/migração ou legado a desativar. Candidatos: outbox própria, recibos por operação, workers/leases próprios, reconciliação integral, tombstones, gerações, modos primary/shadow. Preservar os que sejam necessários até teste de equivalência; manter leitor/recuperador legado temporário, sem dois escritores permanentes. Não usar `clearIndexedDbPersistence`, apagar outbox ou restaurar snapshot antigo como transição.

### Gates separados (sequência de autorização, não plano de implementação)

- **G0 — SPEC:** aprovação do documento. Nenhuma implementação antes do Writing Plans e GOAL autorizados.
- **G1 — Pré-condições:** inventário Git/versão/infraestrutura; backup Git + exportações locais/remotas consistentes, incluindo pendências, conflitos, revisões, tombstones e metadados necessários. Validar restauração isolada. Confirmar acesso/quotas/identidade das contas, inventário dos dispositivos conhecidos e fonte de dados. Se não for possível obter baseline completa, não migrar.
- **G2 — Prova isolada:** Emulator/Auth Emulator e perfis exclusivos; harness aborta se atingir projeto real. Dados sintéticos representativos, inclusive legados e pendentes. Comparar arquitetura atual e alvo com mesmas fixtures/jornadas. Não criar V3/repositório permanente. Prova de offline durável, concorrência, consumo e backup.
- **G3 — Conversão e compatibilidade:** conversão determinística, repetível, sem truncamento; simular com snapshots sanitizados quando autorizado. Manifesto por entidade/ID/hash semântico e relações, contabilizar exclusões e conflitos, diferenciar ausência/desconhecido. Classificar todas as pendências: confirmadas, não enviadas, ACK ambíguo, conflito. Não migrar operação duvidosa como novo write cego. Resolver/reconciliar com prova ou manter recuperável; não descartar. Testar clientes antigos e retornos após offline. Verificar Rules, autenticação, limites e rollback.
- **G4 — Gate humano de cutover:** apresentar estratégia e evidências, custos, janela, bloqueio efetivo de escritores antigos (fence server-side ou isolamento compatível comprovado, inclusive Service Worker antigo e cliente offline), sequência de migração e rollback. Uma flag apenas no frontend não é fence. D07 aprova a direção, não uma mutação real. Alterações de Rules/infraestrutura, migração real, ativação do protocolo novo em produção e descarte de dados exigem autorização específica. Não realizar dual-write permanente. Se não houver fence/compatibilidade segura, manter a versão anterior e registrar bloqueio específico.
- **G5 — Cutover autorizado:** snapshot e verificação imediatamente anteriores; impedir novos writes antigos sem perder pendências; conversão/staging com validação de completude antes de ativar destino; uma única autoridade ativa, migração idempotente e retomável. Se houver mudanças no esquema, preservar origem sem uso ativo; não apagar. Verificar cliente novo e antigo, versão publicada e integridade. Se migração falhar, parar antes de descartar dados; recuperar conforme plano.
- **G6 — Homologação:** produção autenticada e clientes físicos desktop/tablet/Android, sem testes destrutivos reais; mutações sintéticas em ambiente isolado. Comparar conjuntos/IDs/conteúdo, não só quantidades. Comprovar que o novo código usa o modelo novo de verdade (não apenas interface escondendo o antigo). Ausência de acesso externo é NOT_RUN, não PASS.
- **G7 — Retirada e freeze:** só desativar definitivamente mecanismo legado após prova de que nenhuma pendência depende dele e versões antigas são tratadas. Excluir dados remotos antigos apenas por autorização separada, nunca automaticamente. Congelar desenvolvimento quando gates técnicos atendidos, registrar validação externa faltante sem declarar homologação integral. Sete dias de uso normal, sem otimizações especulativas.

### Rollback

Antes do cutover, manter deploy seguro e artefatos de origem. Depois do cutover, rollback de código só é permitido se compreender as novas escritas e pendências; caso contrário, usar recuperação/forward fix ou conversão reversa validada que preserve alterações posteriores. Não restaurar backup pré-migração sobre dados novos. Validar interrupção antes/depois de cada fronteira e troca de versão com outbox/cache pendentes. Não desativar proteções, reverter indiscriminadamente commits anteriores nem perder histórico. Registrar ponto de não retorno e autorização aplicável.

## 7. Performance, Service Worker e gratuidade

Reaproveitar padrões do MyBacklogV2: estado por domínio/deltas, status separado, lazy load quando já existente, não recarregar todas as coleções após CRUD. Perfil antes/depois sob condições iguais e DevTools sem Update on reload. Diagnosticar long tasks, inicialização, renderizações, requisições, bytes e recursos cacheados; corrigir apenas gargalos comprovados. `src/sw.js` tem precache amplo e revalidação com no-store; `sw-register.js` recarrega ao trocar controller. Validar estratégia de assets versionados (cache-first apenas para imutáveis com identidade correta), imports com query antiga, instalação, atualização coerente e fallback offline. Não misturar releases nem recarregar compulsoriamente durante cronômetro, formulário, persistência ou importação. Não enfraquecer COOP/CSP por aviso de console sem defeito demonstrado.

FIRESTORE_SPARK_ONLY e CLOUDFLARE_FREE_ONLY. Firestore Standard: 50 mil leituras/dia, 20 mil escritas/dia, 20 mil exclusões/dia, 1 GiB armazenado, 10 GiB transferência de saída/mês, confirmar edição e limites oficiais. Cloudflare Worker/KV: confirmar plano Free, quotas, limites de valor e tamanho, operações por chave e armazenamento. Backup manual limitado à capacidade gratuita. Sem billing, Blaze, TTL/PITR/backups gerenciados pagos, serviços novos pagos ou polling. Batches reduzem requisições, não necessariamente operações faturáveis. Comparar documentos lidos/escritos/excluídos, listeners, reconexões, regras, armazenamento e bytes, separando métricas do Emulator/estimativas das reais do console. Não tratar CSS/JS do Cloudflare como leitura Firestore. Orçamentos internos são metas, não motivo para descartar mudanças. Não prometer economia numérica antes do benchmark.

## 8. Matriz de aceite funcional e técnico

Cada linha precisa de teste, commit, ambiente, evidência, estado PASS/FAIL/NOT_RUN/BLOCKED/N/A. Não promover teste de helper a prova E2E. Reaproveitar suítes anteriores quando ainda válidas; executar regressão aplicável no HEAD final.

| ID | Jornada/gate | Critério |
|---|---|---|
| A01 | Login, primeiro acesso e cache frio | Dados corretos, nunca sobrescrever com vazio; logout/troca UID isolados. |
| A02 | Abertura/reload offline | Dados previamente carregados disponíveis; edição durável após fechar/reabrir; cache frio offline tratado. |
| A03 | CRUD acadêmico | Alteração local otimista, confirmação e delta no segundo cliente; IDs estáveis e sem eco. |
| A04 | Reta Final | Importar A, excluir A, importar B, reload, segundo cliente; A não ressurge, B íntegra, histórico preservado; payload inválido e limite sem mutação indevida. |
| A05 | Calendário e Ciclo | Eventos, recorrência e referências coerentes; edição/exclusão persistem. |
| A06 | Cronômetro, Pomodoro e sessão | Iniciar/pausar/retomar/concluir; sem reset por sync/SW; sessão não duplica. |
| A07 | Editais e assuntos | Importar, editar, progresso e exclusão em cascata coerente; edital verticalizado e anteriores preservados. |
| A08 | Revisões, hábitos, pontos fracos, banca | Regras e histórico preservados; estado derivado correto. |
| A09 | Página inicial, Study Organizer, dashboard, histórico/estatísticas | Valores equivalentes, navegação responsiva, sem reset de UI. |
| A10 | Duas abas, dois clientes e três dispositivos quando disponíveis | Sem escrita duplicada; liderança nativa, mudanças simultâneas e retorno offline tratados. |
| A11 | Conflito / exclusão versus edição | Sem perda silenciosa, ressurreição ou sobrescrita de campo independente. |
| A12 | Quota, rede, permissão, ACK ambíguo e reload | Pendências recuperáveis; sem tempestade; status correto; recuperação segura. |
| A13 | Botão Firestore | Clique único/dobrado, online/offline, timeout, novos writes durante espera, falha e confirmação sem resync integral. |
| A14 | Botão Cloudflare | Backup completo/pendente, cache parcial, duplicação, divergência, concorrência, 401/429, integridade; nenhum pull destrutivo automático. |
| A15 | Backup JSON, Drive existente e restore | Preservar capacidades existentes; round-trip e restauração isolada; não transformar Drive em motor concorrente. |
| A16 | Migração/rollback | Igualdade semântica por entidade, operações pendentes preservadas, cliente antigo contido, interrupção retomável, rollback sem perda de writes novos. |
| A17 | SW/cache e performance | Atualização coerente, offline, sem reload inseguro, sem skeleton/piscada/queda de foco ou formulário durante sync. |
| A18 | Ociosidade e consumo | 10 minutos após estabilização: zero escritas redundantes, sem loop ou polling; tráfego legítimo distinguido; benchmark comparável. |
| A19 | Segurança | Rules adversariais, isolamento UID, credenciais não expostas, cache de conta e backup protegidos. |
| A20 | Integração e produção | Main consistente, deploy efetivo, V2 preservada, desktop e Android reais quando acessíveis; freeze. |

Metas: zero perda/corrupção conhecida, zero P0/P1 comprovado aberto, zero reconstrução global por status, zero escrituras remotas redundantes em ociosidade, nenhuma regressão material de consumo/latência, redução estrutural comprovada (inventário dos caminhos removidos/desativados e um único replicador). Não impor metas arbitrárias de linhas/testes. Testes de volumes superiores são opcionais quando necessários para paridade, não outra missão de escalabilidade. Revisão independente focada nos invariantes, migração e rollback; se indisponível, declarar e fazer revisão técnica alternativa, sem fingir independência.

## 9. Governança e encerramento

Main-first, sem Actions novas, PR apenas se exigido, isolamento temporário se necessário para prova sem risco, não deixar branches/worktrees experimentais abandonados. Preservar commits exclusivos e V2. Sem força, reset destrutivo, limpeza de storage ou exclusão de backups. Integrar/publicar somente após autorização e gates. Atualizar registro existente e documentação concisa. Não impor outra sequência de GOALs MASTER.

Entregável futuro do GOAL: `ESTUDO-ORGANIZADO-V1-SYNC-SIMPLIFICATION-FINAL.zip`, com spec/plano/decisões, mapa legado->alvo, inventário/matriz de paridade, diff completo, evidências RED/GREEN e E2E/Emulator, benchmark equivalente, segurança/Rules, migração e rollback, revisão, Git/deploy, limitações e SHA256SUMS. Sem backups privados, tokens, logs sensíveis ou dados acadêmicos reais. Verificar CRC, hashes e SHA externo. O ZIP é obrigação da implementação futura, não produzido nesta etapa de SPEC.

Encerramento: `V1_SIMPLIFIED_SYNC_RELEASED_FREEZE_ACTIVE` somente após gates aplicáveis e homologação real; `V1_SIMPLIFIED_SYNC_TECHNICALLY_VERIFIED_EXTERNAL_VALIDATION_PENDING` quando houver validações externas faltantes; `V1_SIMPLIFICATION_CUTOVER_BLOCKED_WITH_EVIDENCE` se segurança/compatibilidade/autorização bloquear; `V1_SIMPLIFICATION_PARTIAL_WITH_EVIDENCE` se requisitos essenciais permanecerem não implementados. Nunca confundir spec aprovada, implementação, teste, integração, deploy e homologação.

## 10. Detalhes técnicos a definir no Writing Plans (sem nova decisão de produto)

Versão exata do SDK e exportações disponíveis; mapeamento de coleções/IDs/campos; adapter mínimo da interface atual; política de merge por domínio; prova de completude do cache; fencing e rollback; formato/compatibilidade do backup Cloudflare (preferir imutável); limite de espera do botão manual; estratégia de cache dos assets; comandos de teste e ordem das tarefas. São decisões técnicas propostas para satisfazer D01–D12, não autorização para alteração remota. Caso a solução segura exija mudar o escopo ou custo, parar a ação específica e apresentar o gate.

## 11. Fontes técnicas

- Firebase: https://firebase.google.com/docs/firestore/manage-data/enable-offline
- Firebase listeners: https://firebase.google.com/docs/firestore/query-data/listen
- Firebase JS API: https://firebase.google.com/docs/reference/js/firestore
- Firebase snapshot metadata: https://firebase.google.com/docs/reference/js/firestore.snapshotmetadata
- Firebase transações: https://firebase.google.com/docs/firestore/manage-data/transactions
- Firebase quotas e cobrança: https://firebase.google.com/docs/firestore/quotas e https://firebase.google.com/docs/firestore/pricing
- Cloudflare KV: https://developers.cloudflare.com/kv/api/write-key-value-pairs/ ; https://developers.cloudflare.com/kv/concepts/how-kv-works/ ; https://developers.cloudflare.com/kv/platform/limits/ ; https://developers.cloudflare.com/kv/platform/pricing/
- V1 baseline: https://github.com/matheussilva421/estudo-organizado/tree/0b50d74bc1bb3eade28019d3d78d8cc447f7de7a
- MyBacklogV2 (referência privada, somente leitura): https://github.com/matheussilva421/MyBacklogV2

## 12. Gate de aprovação

D01–D12: aprovadas pelo usuário. SPEC v1.0: aguardando aprovação expressa. Não iniciar implementação. Após aprovação, Superpowers Writing Plans deverá decompor esta SPEC em tarefas, testes, arquivos, dependências, gates e sequência de execução. Gate de cutover real permanece separado. Não houve subagente independente disponível nesta conversa; a SPEC foi submetida a autoconsistência técnica, não a uma revisão independente. Não houve mudanças no repositório ou produção.
