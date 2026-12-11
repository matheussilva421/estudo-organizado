# G1 remoto — baseline real e dry-run de conversão

**Data:** 11/12/2026
**Conta V1:** identificada no Firebase Console; UID omitido dos relatórios.
**Projeto:** `app-de-estudos-14564`
**Geração ativa:** `v1_f4f9af2923d3b0da9599de32e1c897ae4ef46903`
**Método:** Chrome já autenticado + SDK Firebase público, página isolada somente-leitura, sem iniciar o app nem o worker legado. Nenhum token/cookie foi extraído.

## 1. Export remoto

- Arquivo privado: `remote-export-v3.json`
- Tamanho: **8.291.214 bytes**
- SHA-256: `3624b3254456417446cb9247aa75bf615a55baf736569bace49241ec6cd86c0a`
- Foram preservados fora do Git e do ZIP de revisão.
- Duas capturas independentes (10:13 e 10:15) foram semanticamente idênticas após remover `generatedAt`.

### Cobertura

- `v1SyncControl/current`: schema 1, geração ativa, **sem `state`**.
- `v1SyncNamespaces/{generation}`: manifesto `active`, revisão 2, `sourceSha256` e `businessDigest`.
- Coleções do namespace: `editais` 4, `disciplinas` 49, `eventos` 843 documentos, `habitos` 225, `retaFinalBlocos` 508, `meta` 7, `tombstones` 5, `operations` 1.820.
- `snapshots/main`: disponível, mas de **23/11/2026**, com 360 eventos e 140 blocos; é histórico e não foi usado como estado atual.
- `v1SimpleControl/current` e `v1SimpleNamespaces` não puderam ser lidos (permission-denied); a árvore do console não os mostra. Não foram tratados como existentes.
- As listagens de coleções `syncMeta`, `v1SyncControl`, `v1SyncNamespaces` e `v1SimpleControl` são negadas pelas Rules; documentos e subcoleções conhecidos foram lidos diretamente.

## 2. Estado ativo derivado

Os documentos do namespace são envelopes com `data` JSON. Após excluir envelopes `deleted`, o estado ativo tem:

| Conjunto | Ativos | Deletados |
|---|---:|---:|
| Editais | 4 | 0 |
| Disciplinas | 49 | 0 |
| Eventos | 454 | 389 |
| Hábitos | 225 | 0 |
| Blocos de Reta Final | 120 | 388 |
| Meta | 7 | 0 |
| Tombstones | 5 | 0 |
| Operações/recibos | 1.820 | 777 marcados `deleted` no recibo |

## 3. Achado material: 114 colisões de slot de eventos

O `meta:$root` remoto tem 340 slots de eventos, enquanto existem 454 eventos ativos. Há **114 grupos de dois eventos** apontando para o mesmo `path` `['eventos', n]`; os dois envelopes têm `deleted: false` e recibos válidos. Os demais conjuntos não têm colisões de path.

A conversão não pode escolher um dos dois silenciosamente. O dry-run aplicou um remapeamento determinístico: preserva os IDs, ordena os eventos pelo índice antigo e, em empate, por `entityId`, e atribui 454 slots únicos. Nenhum evento, campo ou ID foi descartado.

### Resultado do dry-run

- Estado reparado: 4 editais, 49 disciplinas, **454 eventos**, 225 hábitos e **120 blocos**.
- `reconstituteBackupV12` concluído após o remapeamento.
- Manifesto de conversão: total **863**, `complete: true`, `cutoverBlocked: false`.
- `businessDigest`: `411a5742b6986172c5e4cfba84c1e6468c2b2cb0f162ca6c3c2afe722acc1a16`.
- Hash do manifesto: `15fd7318feb6054e4b95b947eda04232d6660ca28ae34f2b4f56046c3b629273`.
- Equivalência semântica origem reparada ↔ registros convertidos: **0 diferenças**.

## 4. Recibos

- 1.820 `opId` únicos; nenhum duplicado.
- 0 divergências de schema/generation.
- 0 divergências entre envelope e recibo para os registros com recibo.
- 501 registros ativos são baseline de migração/revisão 1 e não possuem recibo, comportamento previsto pelo leitor (`revision <= 1 && !receipts.has(opId)`).

## 5. Limitações

- A remoção dos 114 caminhos duplicados é uma correção de representação, não uma decisão sobre qual evento é “mais novo”. Os 454 eventos permanecem preservados; a UI pode apresentar eventos antigos e novos que antes compartilhavam slot.
- `syncMeta` e listagens de controle são negados ao cliente; foram preservados os documentos conhecidos.
- Snapshot/main é antigo e não prova o estado atual; a fonte atual é o namespace.
- Dispositivos físicos e pendências locais de outros aparelhos continuam **NOT_RUN**; a recuperação tardia permanece sintética.
- Nenhuma escrita remota, Rule, Worker ou migração real foi executada nesta captura.


