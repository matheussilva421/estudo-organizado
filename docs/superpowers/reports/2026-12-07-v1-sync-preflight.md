# Preflight T00 — V1 Simplificação da Sincronização

Data: 2026-12-07 (America/Fortaleza).

## Resultado

T00 executado apenas nas partes seguras. O backup Git está protegido e sua restauração isolada foi verificada. G1 permanece BLOCKED quanto ao inventário acadêmico completo, exportações por dispositivo/UID e console/quotas, pois não havia dispositivo conectado nem export acadêmico acessível. Nenhuma versão publicada foi alterada.

## Git e workspace

- Baseline remoto da SPEC: main 0b50d74bc1bb3eade28019d3d78d8cc447f7de7a; versão 10.21.
- main local: 1e2a0b7c512d5067d543737bb3ec6a176e972bcc, sete commits atrás de origin/main, com 40 arquivos rastreados modificados e dois untracked preexistentes.
- Trabalho do GOAL isolado em .worktrees/v1-sync-simplification, branch local codex/v1-sync-simplification, sem push.
- Branches remotas preservadas: main, v2, docs/superpowers-estudo-organizado-v2-design e docs/superpowers-estudo-organizado-v2-f0-plan.
- PRs abertos consultados pela API pública: zero.
- Proteção de branch: NOT_RUN; GitHub CLI sem autenticação.
- V2 preservada; nenhuma alteração no repositório/workspace da V2.

## Backup recuperável

- Bundle: .goal-work/private-backups/20261207-141818/estudo-organizado-all-refs.bundle.
- Bundle verificado: 34 refs, história completa, SHA-256 DFE2E44FE9DBE5E3ABA8CDD6A1CA17FBDE4DA1EC95A448DB705F162F6C5B2D42.
- Patch da árvore rastreada: working-tree-tracked.diff, SHA-256 477E9E4352305B9BE74CACABAE2DBAE6268E6941F4B6F80A42231CD970573D41.
- Untracked: untracked-files.zip, SHA-256 C0C0CE019D19D77572B120E3C9182C19C3E16D3F649BEEC11BB056681CE09215.
- Restauração em clone isolado: 42/42 arquivos iguais após normalização de CRLF; bundle e patches aplicados sem perda de conteúdo.
- Este backup protege código/estado Git; não é backup acadêmico.

## Infraestrutura observada

- Produção respondeu HTTP 200 em https://estudo-organizado.matheussilva421.workers.dev/; sw.js servido com APP_VERSION 10.21.
- Worker de hosting: estudo-organizado; binding ASSETS; sem KV no wrangler.jsonc.
- Backup Cloudflare é componente separado (scripts/cloudflare-worker.js, ESTUDO_KV, chave única estudo_estado_v1). Get+put sem CAS não satisfaz concorrência segura; T10 deve bloquear overwrite inseguro se mantiver esse contrato.
- Firebase público configurado para o projeto app-de-estudos-14564; Spark/quotas e identidade autenticada NOT_RUN.
- SDK efetivo firebase 12.12.1; esbuild 0.28.0; Vitest 3.2.4; Playwright 1.59.1.
- CLIs locais: Node 26.13.0, npm 12.2.2, Firebase CLI 15.8.0; Wrangler não instalado localmente.
- Emuladores definidos: Auth 127.0.0.1:9099 e Firestore 127.0.0.1:8085; fallback 9097 não é autoridade.

## Dispositivos e dados

- adb não estava disponível; nenhum dispositivo físico conectado foi enumerado.
- Nenhum export acadêmico JSON foi encontrado em Downloads ou no workspace consultado.
- UID, geração ativa, pendências, recibos, tombstones e conflitos reais: NOT_RUN.
- Consequência: G1 BLOCKED; migração/cutover permanece proibido. Trabalhos sintéticos T01-T14 podem prosseguir.

## Espaço

- C: com 431,42 GiB livres; nenhuma atividade capaz de esgotar o disco foi iniciada.

## Estado do checkpoint

- G0: PASS, documentos aprovados e hashes válidos.
- G1 Git: PASS com restauração isolada verificada.
- G1 de dados/infra/dispositivos: BLOCKED/NOT_RUN conforme acima.
- G2-G4: ainda não avaliados.

