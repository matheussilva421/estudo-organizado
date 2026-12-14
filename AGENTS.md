# Repository Guidelines

## Project Structure & Module Organization
`src/` contains the app: `index.html`, `manifest.json`, `sw.js`, `css/styles.css`, and feature modules in `src/js/`. Keep new logic inside existing module split (`store.js` for persistence, `logic.js` for domain rules, `views.js` for rendering, `components.js` for reusable UI pieces). Prefer responsibility-based folders under `src/js/` such as `views/`, `ui/`, or `services/`. Use `scripts/` only for one-off maintenance. Keep all documentation in `docs/` (root) — see `docs/README.md` for the layout. `src/` holds only shipped app code.

## Build, Test, and Development Commands
Run locally:

```powershell
.\Abrir_Estudo_Organizado.bat
```

Manual serving:

```powershell
python -m http.server 8000 --directory src
npx http-server src -p 8080
```

Cloudflare deploy:

```powershell
npx wrangler dev
npx wrangler deploy
```

## Coding Style & Naming Conventions
Plain HTML, CSS, and vanilla ES modules. 2-space indentation, semicolons, single quotes. `camelCase` for functions/variables, `UPPER_SNAKE_CASE` for constants, `kebab-case` for filenames. Preserve zero-framework approach.

## Testing Guidelines
Every change needs automated tests when possible plus manual verification: load app, exercise flow, refresh to confirm IndexedDB persistence, re-check dashboard/calendar views. Verify desktop and mobile layouts. For sync changes, test success and failure states.

Recommended commands:

```powershell
npm test
npm run test:e2e
```

## Testes web, autenticação e automação de navegador

- Use o identificador `estudo-organizado` para a V1. A aplicação é uma SPA/PWA em HTML, CSS e módulos JavaScript, com dados locais em IndexedDB, sincronização em Firestore e backups independentes via Cloudflare e Google Drive. O Cloudflare Worker entrega os arquivos públicos e encaminha `/__/auth/*` para o Firebase. O login real de sincronização usa Firebase Auth com Google via popup e fallback por redirect.
- Local: `python -m http.server 8000 --bind 127.0.0.1 --directory src` em `http://127.0.0.1:8000/` ou `Abrir_Estudo_Organizado.bat` em `http://localhost:8000/`. Use `npm run mock` para a origem sintética `http://127.0.0.1:18765/`. O `playwright.config.js` sobe o servidor estático em `18345` e o mock em `18765` por padrão. Preserve a origem exata ao reutilizar sessões. O servidor estático carrega a configuração Firebase de produção por padrão.
- Produção: `https://estudo-organizado.matheussilva421.workers.dev/`. O HTML de `/` e seus assets são públicos. O gate de primeiro acesso pode impedir a navegação interna, inclusive para Configurações, até a inicialização autenticada. O documento `users/{uid}/v1SimpleControl/current` é uma leitura protegida pelas Rules do Firestore. A configuração versionada da V1 define um Worker e não identifica um staging web dedicado. Confirme origem, projeto Firebase e conta antes de testar qualquer outro ambiente.
- Comece por `npm test` ou pelo teste local focado `npm run test:e2e:release -- tests/e2e/smoke-critical.spec.js`. Para Firebase integrado, use `firebase emulators:start --only auth,firestore --project demo-estudo-v1-simple-app` com Auth `127.0.0.1:9099` e Firestore `127.0.0.1:8085` conforme `firebase.json`. Se `firebase` estiver fora do PATH, execute com Node o `lib/bin/firebase.js` do Firebase CLI instalado e use um JDK compatível. Em outro terminal, defina `$env:FIREBASE_AUTH_EMULATOR_HOST='127.0.0.1:9099'` e `$env:FIRESTORE_EMULATOR_HOST='127.0.0.1:8085'` e rode `npm run test:e2e:release -- tests/e2e/simple-app-integration.spec.js`. O teste injeta a configuração demo e os dois hosts antes do boot e cria contas sintéticas por e-mail. Para um teste ad hoc, preserve esse isolamento, bloqueie a rede externa e use dados sintéticos. Use `npm run test:rules` para as Rules com o Firestore Emulator ativo.
- Leia a skill global `browser-testing` e o `README.md` em `%USERPROFILE%\.codex\browser-testing` antes de operar. Use o Playwright desse diretório, resolvido pelo caminho absoluto do pacote, e o Chromium compatível já instalado. A suíte do repositório usa seu próprio `@playwright/test` e aceita `PW_EXECUTABLE_PATH` para apontar a um binário existente.
- Reutilize primeiro, em headless, `auth/estudo-organizado/production/storage-state.json` na infraestrutura global. Em seguida, procure o perfil dedicado em `profiles/estudo-organizado/production/` ou o perfil de captura já existente em `profiles/estudo-organizado/production-cdp/`. Use `lib/profile-session.cjs` (`openPersistent`) ou o wrapper de lock homologado. Confirme o canal compatível com o perfil e feche o contexto para liberar o lock. Em seguida, considere o Playwright MCP pelo launcher com perfil dedicado. O MCP padrão usa perfil compartilhado. Separe estado e perfil por ambiente e, quando necessário, por conta. Locks ocupados ou ambíguos exigem diagnóstico e encerramento confirmado, sem remoção forçada.
- Para estabelecer ou renovar uma sessão, confirme primeiro o estado e o perfil existentes, tente a renovação normal do SDK e avalie o emulador. Se for indispensável autenticar de novo, prepare `bin/cdp-capture.cjs <url> <perfil> <storage-state.json>` da infraestrutura global e solicite uma única intervenção para login manual no Chrome dedicado. Confira a identidade antes de preservar o estado. Use Playwright direto com `context.storageState({ path, indexedDB: true })`, pois a exportação do MCP não inclui IndexedDB. Navegador pessoal e Computer Use exigem autorização e ficam por último, nessa ordem. Registre `BLOCKED` em caso de MFA, CAPTCHA ou restrição OAuth sem solução autorizada. Preserve o estado existente até confirmar o substituto.
- Em produção, limite o aceite padrão à navegação e a leituras. Prefira contexto descartável, service worker bloqueado e rede restrita a assets, leitura/renovação de Auth e leituras explícitas do Firestore. Bloqueie canais de sincronização, backup e chamadas de escrita antes de carregar o app, pois a sincronização pode iniciar no boot. Não dispare sincronização manual, importação, restauração, migração, exclusão ou envio de backup com dados reais sem autorização específica. Alterações de Rules, deploy e configuração global ficam fora da homologação padrão.
- Para dar `PASS` à sessão, confirme o usuário esperado pelo Firebase Auth e uma leitura real protegida, como um GET do documento de controle do próprio UID com HTTP 200. Navegue ao fluxo pedido e confirme-o separadamente. Valide a persistência fechando o navegador e repetindo identidade e leitura em outro processo. Registre apenas resultados sanitizados. Mantenha evidências em `artifacts/estudo-organizado/<ambiente>/` da infraestrutura global e deixe cookies, tokens, estados e perfis fora do Git, de traces, screenshots e relatórios.

## Low-Context Agent Workflow
For small changes, read only directly related files plus direct imports. Do not scan whole repository.

Do not read, list, or search by default:

- `node_modules/`
- `.git/`
- `.claude/`
- `.sisyphus/`
- `.playwright-mcp/`
- `coverage/`
- `playwright-report/`
- `test-results/`
- `_local_archive/`
- `output/`
- `src/vendor/`
- `docs/plans/`
- `package-lock.json`

Scoped search:

```powershell
rg "termo" src tests scripts -g '!src/vendor/**' -g '!node_modules/**' -g '!coverage/**' -g '!playwright-report/**' -g '!test-results/**' -g '!package-lock.json'
```

## Microchange Mode
For text, CSS, localized UI, or small logic changes:

- name files to touch before editing;
- avoid broad exploration;
- run specific test first;
- do not run coverage, full E2E, `test:all`, commit, push, or PR unless user asks for closure.

`README_DEV.md` contains file map and test matrix. See `docs/context-budget-playbook.md` for context policies and subagent guidelines.

## Closure Mode
When user asks to finish, publish, commit, push, release, or validate:

- review `git diff --stat`;
- run targeted tests first;
- run `npm test`;
- run E2E when change affects UI flow, sync, PWA/offline, or visible layout;
- stage only intended files;
- commit with scoped conventional message;
- push only when requested or task says to update GitHub.

## Commit & Pull Request Guidelines
Scoped conventional commits: `<type>(<scope>): <imperative summary>`. PRs need concise description, linked issue, manual test steps, and screenshots for UI changes.

## Security & Configuration Tips
Do not commit tokens, OAuth credentials, or exported study data. Keep Cloudflare secrets in Wrangler/environment bindings. Document new config in `README.md` or `docs/`.

## Frontend Boundary Rules
Prefer delegated events and explicit `data-action` contracts over inline handlers. Prefer DOM helpers over growing HTML template strings. When touching large files like `views.js` or `styles.css`, make smallest useful extraction toward dedicated module.

<!-- AI-HANDOFF:START -->
Em uma nova sessao (startup/clear), leia .ai/CURRENT.md, o historico diario mais recente e, como fallback, .aicli/handoff-*.md.
Valide .ai/RECOVERY.md e o estado real do Git; se branch/commit divergirem, avise e nao retome automaticamente.
Mostre um resumo e pergunte ao usuario se deseja retomar. Sempre aguarde uma segunda mensagem antes de agir, mesmo se a primeira ja disser continuar.
Nao repita a pergunta em resume/compact. Se o usuario recusar, execute a acao publica SuspendProjectResume para arquivar o estado anterior e substituir CURRENT.md atomicamente.
Ao fim de cada turno util, grave o intent schema 2.0 no pending.json indicado pelo hook SessionStart; o hook Stop promove o checkpoint automaticamente.
Turno util inclui mudanca de arquivo/estado, teste ou milestone concluido, decisao aceita ou mudanca da proxima acao. Nao registre explicacoes puras, prompts, transcricoes ou segredos.
<!-- AI-HANDOFF:END -->
