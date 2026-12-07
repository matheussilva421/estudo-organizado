# Task T05 — Comandos de domínio e paridade CRUD

## Resultado

Implementados `buildCommand`, `executeCommand` e `normalizeStateRecords` em `src/js/sync/simple/domain-commands.js`, convertendo o estado aninhado em documentos `editais`, `disciplinas`, `eventos`, `habitos`, `retaFinalBlocos` e `meta`, com tombstones separados. Eventos derivados e campos operacionais não são enviados. Revisões/arquivo ficam em `meta:$root`; `planejamentoArquivado:null` permanece slot do root, conforme o codec.

O diff de negócio só gera escritas a partir de `origin: 'user'`. Patches são por folha. IDs de intenção são determinísticos por UID/geração, ação e estado canônico before/after; parâmetro aleatório recebido não os altera. Remoção contra projeção ausente/alterada produz conflito recuperável em draft local, sem recriar documento. Cascata de edital inclui as disciplinas descendentes e somente referências/eventos alterados na mesma ação.

`action-bridge.js` exige instalação explícita de harness e captura estado apenas durante `begin/end` em volta do handler delegado. Sem bridge instalado, o dispatcher mantém o comportamento existente. Não houve alteração de handlers nem de boot; o repositório expõe a persistência de draft T03 para conflitos sem write remoto.

## TDD e verificações

- **RED:** o teste foi criado antes do módulo de produção e falhou porque `domain-commands.js` não existia.
- **GREEN:** os oito nomes pedidos passam; também há testes de instalação/inatividade do bridge, chamada real do dispatcher e persistência local de conflito.
- **Unit focado:** `npm run test:unit -- tests/unit/simple-domain-commands.test.js tests/unit/simple-repository.test.js tests/unit/simple-projection.test.js tests/unit/action-contracts.test.js tests/unit/boot-reconciliation.test.js` — PASS, 5 arquivos, 67/67 testes. A contagem reconhecida pelo controlador para o conjunto focado requerido foi 52/52; os 15 adicionais são regressão de repositório já existente e novo caso de draft.
- **Sintaxe:** `node --check` nos módulos e specs alterados — PASS.
- **Diff:** `git diff --check` — PASS.
- **E2E:** **NOT_RUN**. A tentativa inicial não iniciou porque o executável Chromium configurado pelo Playwright não existe no caminho isolado reportado pelo runner (`chromium_headless_shell-1255/.../chrome-headless-shell.exe`). O spec ficou como scaffold explicitamente marcado `test.skip`, pois o harness sintético atual não instala UI com bridge/repository para jornadas A03/A05–A09. Nenhum download foi iniciado; não há alegação de E2E PASS.

## Arquivos

- `src/js/sync/simple/domain-commands.js`
- `src/js/sync/simple/action-bridge.js`
- `src/js/sync/simple/repository.js` — expõe salvamento local de draft sob validação de escopo.
- `src/js/ui/actions/dispatcher.js` — begin/end ao redor do handler delegado quando há injeção explícita.
- `tests/unit/simple-domain-commands.test.js`
- `tests/unit/simple-repository.test.js`
- `tests/e2e/simple-domain.spec.js`
- Este relatório.

## Limitações e estado

- A captura central observa mudanças ao redor da ação delegada e só persiste entidades/domínios cobertos pela normalização; não substitui validação semântica específica dos fluxos multi-lote de Reta Final (T06).
- Mudanças concorrentes em campos distintos são aplicadas em dot paths; conflito do mesmo campo é mantido no draft de recuperação. Não há transação online nem garantia de CAS; conteúdo parcialmente conflitante não é enviado.
- Estado Git inicial limpo em `codex/v1-sync-simplification`, 11 commits à frente de `origin/main`. Commit será local; sem push, deploy, Rules ou backend real.
- Espaço C: observado em aproximadamente 418,58 GiB livres antes de terminar; apenas arquivos pequenos de código/teste/relatório foram produzidos. Nenhum temporário foi criado intencionalmente.

## Correção T05 — round 1/5

- **Achado:** chamadas `void endAction()` e Promises retornadas por handlers bridged poderiam rejeitar sem consumidor no loop de eventos.
- **RED:** três novos testes falharam porque `invokeActionHandler` ainda não estava exportado: encerramento síncrono rejeitado, handler assíncrono rejeitado e preservação do retorno quando bridge ausente.
- **GREEN:** `invokeActionHandler` ficou exportado para injeção de teste. Com bridge ativo, rejeições síncronas/assíncronas e falhas de comando são consumidas; aviso e evento `app:simple-command-status` contêm somente ação sanitizada, fase e estado. Falha do comando não é relançada; o repository mantém o draft T03 antes do write remoto. Sem bridge, handler e Promise são devolvidos intactos e exceção síncrona conserva o comportamento legado.
- **Testes focados:** `npm run test:unit -- tests/unit/simple-domain-commands.test.js tests/unit/simple-repository.test.js tests/unit/simple-projection.test.js tests/unit/action-contracts.test.js tests/unit/boot-reconciliation.test.js` — PASS, 5 arquivos, 70/70.
- **E2E:** permanece **NOT_RUN** pelo Chromium/harness UI isolado indisponível registrado acima; nenhuma tentativa/download adicional.
- **Diff:** `git diff --check` executado antes do commit corretivo.
