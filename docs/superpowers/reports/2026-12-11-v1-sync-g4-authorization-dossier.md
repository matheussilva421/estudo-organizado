# Dossiê G4 — autorização da migração V1 simplificada

**Data:** 11/12/2026
**Candidato:** `9e446b7274839777f1d2fd4dbfc98b0fcaa9d2bf` — versão 10.78
**HEAD documental anterior:** `f062c18c58350f27d8e985098ea8e4371b0cf839`
**Produção:** 10.21 — `0b50d74bc1bb3eade28019d3d78d8cc447f7de7a`
**Baseline remota:** `3624b3254456417446cb9247aa75bf615a55baf736569bace49241ec6cd86c0a`
**Manifesto do dry-run:** `15fd7318feb6054e4b95b947eda04232d6660ca28ae34f2b4f56046c3b629273`
**Classificação proposta:** `V1_PRE_G4_READY_WITH_EXPLICIT_RESIDUAL_RISKS`

## 1. O que foi concluído

- Baseline remota real capturada pela conta autenticada, sem iniciar o app legado.
- Namespace completo lido por caminhos diretos, incluindo 1.820 recibos, tombstones e todos os registros ativos.
- Estado atual derivado do namespace: 4 editais, 49 disciplinas, 454 eventos, 225 hábitos e 120 blocos.
- As 114 colisões de slot de eventos foram resolvidas por remapeamento determinístico no dry-run, preservando todos os IDs e payloads.
- Conversão dry-run: manifesto completo, `cutoverBlocked: false`, equivalência semântica zero.
- Backup privado remoto, estado reparado, registros convertidos e manifesto preservados fora do Git/ZIP.

## 2. O que permanece bloqueado

1. **Autoridade Admin:** as Rules permitem criar/atualizar `v1SimpleControl` apenas para token `admin`, e o namespace simple só aceita escrita quando o controle está em `simple`. A migração precisa gravar sob `maintenance` antes da ativação. Sem Admin SDK/credencial legítima, o cliente comum não consegue executar a sequência segura.
2. **Runtime simple de produção:** o candidato 10.78 ainda inicia o runtime simple somente em ambiente sintético (`isSyntheticRuntime()`); T15 precisa habilitar o caminho de produção, com teste e revisão.
3. **Deploy do Worker de backup:** o Worker content-addressed está validado localmente, mas ainda não foi publicado no Cloudflare.
4. **Publicação da aplicação:** a produção está em 10.21; a integração main/push/deploy e a homologação final não foram executadas.

## 3. Sequência exata proposta após autorização

1. Confirmar SHA, janela, backup externo e repetir a captura remota; comparar com `3624b325`.
2. Publicar as Rules candidatas; criar `v1SimpleControl/current` em `legacy` via Admin e avançar para `maintenance`.
3. Confirmar o fence: escritas legadas negadas, controle em `maintenance`, leitura preservada.
4. Capturar novamente o namespace congelado; repetir o remapeamento determinístico dos slots duplicados; gerar manifesto final.
5. Com Admin, escrever os registros convertidos em `v1SimpleNamespaces/{generation}` em lotes idempotentes; não apagar a origem.
6. Verificar conjunto de IDs, conteúdo, relações, histórico, tombstones, recibos e equivalência semântica.
7. Ativar `v1SimpleControl` em `simple`.
8. Habilitar o runtime simple de produção, integrar a main, publicar a aplicação e validar login/leitura/offline/botões.
9. Executar homologação final; retirar o escritor legado ativo; manter apenas leitores de recuperação.
10. Produzir o ZIP final e ativar `DEVELOPMENT_FREEZE`.

## 4. Fence, aborto e rollback

- Fence: `v1SimpleControl` em `maintenance`/`simple` desabilita `legacyWritesEnabled`; o namespace simple só é gravável em `simple`, mas a migração Admin grava em `maintenance` por bypass administrativo controlado.
- Abortar em: hash/ID divergente, evento perdido, colisão não reparada, escrita legada após fence, dois escritores, quota impeditiva, falha de Auth, Rule permissiva, destino parcial exposto ou P0/P1.
- Antes da primeira escrita simple confirmada: reverter para a origem e restabelecer uma única autoridade.
- Depois da primeira escrita simple: forward recovery; nunca restaurar snapshot antigo sobre dados novos.

## 5. Riscos residuais para a decisão

- 114 colisões de path foram remapeadas no dry-run; a UI pode exibir eventos antigos e novos que antes compartilhavam slot. Nenhum evento foi descartado.
- 389 eventos e 388 blocos estão marcados como deletados no namespace; serão excluídos do estado ativo, mas os envelopes e tombstones permanecem na origem.
- Snapshot/main é de 23/11 e não representa o estado atual; não será usado como fonte.
- 57 referências legado evento→aula do backup local permanecem inválidas e não serão saneadas agora.
- Dispositivos físicos e pendências de aparelhos que nunca retornarem continuam fora de alcance.
- A migração exige uma autorização Admin/Cloud Shell específica; o Cloud Shell é gratuito, mas o controle automático recusou a concessão ampla de credenciais antes desta confirmação do usuário.

## 6. Autorização necessária

> G4 — Autorizar a migração controlada do Estudo Organizado V1, candidato `9e446b7274839777f1d2fd4dbfc98b0fcaa9d2bf`, dossiê 11/12/2026, baseline `3624b3254456417446cb9247aa75bf615a55baf736569bace49241ec6cd86c0a`, incluindo o remapeamento determinístico das 114 colisões de slot, publicação de Rules e Worker, controle `maintenance`, fence, migração Admin para `v1SimpleNamespaces`, ativação exclusiva de `simple`, integração/push/deploy, homologação e retirada segura do legado, sem exclusão remota dos dados antigos.

Sem essa autorização, nenhuma escrita remota, Rule, Worker, push, deploy ou migração será executado.


