# Handoff — V1 Sync/UI Stability

**Commits funcionais:** `ef2ba4a5`, `995483c2`, `b5e9010f` e o commit de revisão final
**Versão:** 10.14
**Branch:** `main`, publicada; código em `a2f50701` e documentação no commit seguinte.

## Estado

- Implementação local concluída e revisada.
- Suíte unitária: 192 arquivos, 3.250 testes PASS.
- Firebase Emulator: 8 arquivos, 44 testes PASS.
- E2E: 207/207 cenários PASS em execução dividida. Na passagem comum, 194 passaram; 12 dependentes do Emulator foram repetidos com o Emulator; o cenário nativo skipped passou com Auth Emulator; os 12 multi-dispositivo/offline passaram.
- Importação de edital sem variável de Emulator: 9/9 PASS.
- Ociosidade real de 10 min na build final 10.12: 0 mutações, 0 skeletons, 0 requisições, 0 long tasks, 0 `applyRemoteOperation`; capturas idênticas.
- Pacote final: 383.079 bytes; C: com 242,87 GiB livres; temporários do Emulator removidos.
- Volume sintético: 100 a 5.000 eventos; 5.000 navegam em ~416 ms no Chromium local.
- Push `5d9b6637..a2f50701` e deploy Cloudflare `3482d794-063e-4220-a44a-dafbffd7ea6e` executados em 02/12/2026.
- Produção serve 10.12 no index e no Service Worker; cache `estudo-organizado-v10.12`, reload offline e gate estável por 120 s.
- Sem PR ou escrita em Firebase real.
- A sessão Google autenticada carregou 4 editais, 348 eventos e 128 blocos com “Tudo sincronizado”; 10 min reais tiveram 0 mutações, 0 skeletons, 9 Listen e 2 long tasks (54/53 ms). Modal e scroll foram preservados. O cenário destrutivo de exclusão/importação não foi repetido para preservar os dados.
- P0 corrigido: o registro `meta:planejamentoArquivado` não é mais criado para valor nulo. E2E A→B de 128 blocos passou com 774 operações, 0 conflitos, reload e segundo cliente com 128 blocos; 60 s de ociosidade sem mutações, skeletons, long tasks ou mudança no indicador.
- Limite residual: com 500 blocos, A convergiu, mas a outbox de B não zerou em 15 min; 1.000/5.000 blocos não foram executados. Nenhuma perda foi observada.
- A revisão independente posterior às quatro correções finais não foi concluída; a evidência final é automatizada.
- A produção serve 10.12; as correções estão na 10.14 local, ainda não publicada. Limite suportado: 256 blocos; acima disso a importação é rejeitada. Falta o cenário destrutivo de exclusão/importação e o dispositivo físico.

## Próximo passo

Executar o cenário destrutivo de exclusão/importação da Reta Final com backup e dados reais, além do dispositivo físico. Relatório completo: `docs/reports/2026-12-01-v1-sync-ui-stability.md`. Rollback: `git revert --no-edit 5d9b6637..HEAD`.
