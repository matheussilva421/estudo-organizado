# Dossiê de autorização G4 — Estudo Organizado V1

**Data:** 09/12/2026  
**Candidato de código:** `7a2f3552066e7607a644ec2aa3d76fcda05fb407`  
**Versão:** 10.77  
**Produção:** 10.21 — `0b50d74bc1bb3eade28019d3d78d8cc447f7de7a`  
**Classificação:** `V1_PRE_G4_READY_WITH_EXPLICIT_RESIDUAL_RISKS`  
**Decisão solicitada:** autorizar ou recusar a migração controlada. Nada remoto foi executado.

## 1. O que está comprovado

- Política D: patches por campo com CAS transacional, rascunhos duráveis para edição acadêmica sobre baseline offline, LWW somente em preferências, cronômetro local e conflitos materiais preservados.
- Retorno tardio: cliente 10.21 com estado/outbox legado é lido, comparado à projeção server-side e convertido em rascunhos; intenções seguras recebem CAS e intenções conflitantes permanecem sem escrita. Nenhum evento removido foi ressuscitado no teste.
- Cloudflare: descoberta por `GET /backups`, metadados do escopo, paginação de KV e restauração em navegador novo. Worker content-addressed, sem ponteiro mutável; plano Free confirmado.
- Backup real: 1.435.469 bytes, SHA-256 `832776336f9c05c646f02d6a2e24503fb3c711fe2eccf1d7379b99410fc4a204`, round-trip 446/446. 57 referências evento→aula ausentes são legadas e foram preservadas.
- Regressão: 3.502 unitários, 56/56 Rules, 241 E2E com 3 skips executados à parte, PWA 2/2, emulação 1/1, idle 10 min sem writes/mutações/long tasks.
- Revisão independente final: **APPROVED** por dois revisores no commit `7a2f3552066e7607a644ec2aa3d76fcda05fb407`, sem P0/P1 material remanescente.

## 2. O que não está comprovado

- Export remoto integral pela UI do app: **NOT_RUN**; o perfil de produção não estava autenticado no Firebase.
- Homologação em dispositivo físico: **NOT_RUN**. A emulação Android/tablet passou, mas não é homologação física.
- Inventário de dispositivos que nunca retornarem: indisponível. A recuperação cobre o estado/outbox legado que esteja no navegador quando o app for atualizado.
- Worker remoto, quotas reais de produção e revisão humana detalhada de conflitos: **NOT_RUN**.

## 3. Fence e estado remoto observado

- Firestore contém `v1SyncControl/current` com schema 1, geração e `updatedAt`, mas **sem campo `state`**. O classificador candidato trata esse formato como bloqueado; a produção 10.21 não depende dele.
- `v1SimpleControl/current` não existe. Rules publicadas têm 23.471 caracteres e não contêm `v1SimpleControl`, `v1SimpleNamespaces` nem `maintenance`.
- A migração deverá criar/atualizar o controle para `maintenance` com a geração alvo antes de bloquear escritores legados. Sem isso, o fence por Rules não está ativo.
- Após `simple`, qualquer escrita legada é negada. O cliente antigo mantém a intenção local e o app novo a converte em rascunho.

## 4. Plano exato de migração (somente após G4)

1. Confirmar SHA, janela, backup externo e restauração isolada; repetir export local e registrar hashes.
2. Publicar Rules e Worker candidatos; validar leitura/escrita, CORS, autenticação e fence em ambiente controlado.
3. Provisionar controle `maintenance` com a geração alvo e validar que escritas legadas são negadas, mantendo leitura.
4. Rodar conversão dry-run; conferir manifesto, contagens, hashes, tombstones, pendências e conflitos.
5. Migrar para `v1SimpleNamespaces/{generation}`; executar verificação semântica e amostras de UI.
6. Ativar `simple`; validar cliente novo, cliente 10.21 tardio, botão Firestore, botão Cloudflare, reload offline e segundo cliente.
7. Monitorar erros e manter o legado em recuperação sem escritor ativo.

## 5. Rollback e recuperação

- Antes da primeira escrita confirmada no namespace simple: reversão por conversão reversa, com hashes e equivalência semântica.
- Depois da primeira escrita: **forward recovery**; nunca restaurar snapshot antigo sobre dados novos.
- Em qualquer divergência de hash/ID/relação, perda/duplicação de pendência, escrita legada após maintenance, erro de autenticação, falha de quota, backup não verificado ou dois escritores: abortar.
- Conflitos materiais do retorno tardio permanecem como rascunhos e não são aplicados automaticamente.

## 6. Riscos residuais para decisão

1. Dispositivo que nunca retornar não pode ser recuperado; não há como provar ausência de pendência em hardware desconhecido.
2. O export remoto integral não foi obtido; o backup local pode não representar o remoto mais recente.
3. Conflitos materiais exigem revisão humana; a UI atual mostra atenção e preserva o rascunho, mas a revisão detalhada é mínima.
4. O Worker remoto e as quotas reais não foram exercitados; o plano Free foi confirmado, mas a latência/billing reais não.
5. As 57 referências evento→aula ausentes são preexistentes; não devem ser apagadas sem decisão específica.

## 7. Autorização mínima necessária

Uma autorização de G4 deve citar este dossiê e o candidato `7a2f3552066e7607a644ec2aa3d76fcda05fb407`, a janela, o backup externo, a publicação de Rules/Worker, a migração da geração e a ativação de `simple`. Sem essa autorização, T15–T18, push, deploy, Rules remotas, migração real e ativação permanecem proibidos.


