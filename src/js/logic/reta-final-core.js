// =============================================
// RETA FINAL CORE (puro, sem dependências)
// Núcleo do plano "reta final" importado por JSON: validação do payload,
// matching por nome normalizado contra os editais, rolagem "empilha no dia
// seguinte" e reconciliação de blocos com os eventos. Espelho de
// cycle-progress.js — consumido por logic/reta-final.js e pelo merge de sync
// (sync-center.js), por isso este módulo não pode importar state/app.
// =============================================
import { sha256Utf8 } from '../sync/v1-next/sha256.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
// Texto importado é preservado integralmente até 10.000 caracteres por bloco.
const MAX_RETA_FINAL_NOTAS_LENGTH = 10_000;

function isCivilDate(value) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return year > 0 && month >= 1 && month <= 12 && day >= 1 && day <= days[month - 1];
}

/**
 * Chave de nome para matching: minúsculas, sem acentos (NFD), espaços
 * colapsados. "Direito  Penal " e "direito penal" casam.
 */
export function normalizeNameKey(name) {
  if (name == null) return '';
  return String(name)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export const MAX_RETA_FINAL_BLOCKS = 256;

/** Stable ID for a calendar event derived from one plan block. */
export function deriveRetaFinalEventId({ planId, blockId } = {}) {
  if (typeof planId !== 'string' || !planId.trim() ||
    typeof blockId !== 'string' || !blockId.trim()) {
    throw new TypeError('A planId and blockId are required to derive a Reta Final event ID.');
  }
  return `autorf_${sha256Utf8(JSON.stringify([planId, blockId]))}`;
}

function isPositiveInt(value) {
  return Number.isInteger(value) && value > 0;
}

/**
 * Valida o JSON de importação da Reta Final (schema do plano em
 * docs/plano-reta-final-multi-topico.md). Não muta o payload.
 * @returns {{ valid: boolean, errors: string[] }}
 */
export function validateRetaFinalPayload(payload) {
  const errors = [];
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { valid: false, errors: ['O arquivo não contém um objeto JSON válido.'] };
  }
  if (payload.versao !== 1) {
    errors.push('Campo "versao" deve ser 1.');
  }
  if (!isCivilDate(payload.dataFinal)) {
    errors.push('Campo "dataFinal" deve ser uma data civil válida no formato YYYY-MM-DD.');
  }
  if (payload.minutosPadrao !== undefined && !isPositiveInt(payload.minutosPadrao)) {
    errors.push('Campo "minutosPadrao" deve ser um inteiro maior que zero.');
  }
  if (!Array.isArray(payload.dias) || payload.dias.length === 0) {
    errors.push('Campo "dias" deve ser uma lista com pelo menos um dia.');
    return { valid: false, errors };
  }

  const totalBlocos = payload.dias.reduce((total, dia) =>
    total + (Array.isArray(dia?.blocos) ? dia.blocos.length : 0), 0);
  if (totalBlocos > MAX_RETA_FINAL_BLOCKS) {
    errors.push(`Reta Final excede o limite de ${MAX_RETA_FINAL_BLOCKS} blocos.`);
  }

  payload.dias.forEach((dia, i) => {
    const rotulo = `dias[${i}]`;
    if (!dia || typeof dia !== 'object') {
      errors.push(`${rotulo}: entrada inválida.`);
      return;
    }
    if (!isCivilDate(dia.data)) {
      errors.push(`${rotulo}: "data" deve ser uma data civil válida no formato YYYY-MM-DD.`);
    } else if (isCivilDate(payload.dataFinal) && dia.data > payload.dataFinal) {
      errors.push(`${rotulo}: data ${dia.data} é posterior à dataFinal.`);
    }
    if (!Array.isArray(dia.blocos) || dia.blocos.length === 0) {
      errors.push(`${rotulo}: "blocos" deve ser uma lista com pelo menos um bloco.`);
      return;
    }
    dia.blocos.forEach((bloco, j) => {
      const rotuloBloco = `${rotulo}.blocos[${j}]`;
      if (!bloco || typeof bloco !== 'object') {
        errors.push(`${rotuloBloco}: entrada inválida.`);
        return;
      }
      if (!normalizeNameKey(bloco.disciplina)) {
        errors.push(`${rotuloBloco}: "disciplina" é obrigatória.`);
      }
      const topicos = Array.isArray(bloco.topicos) ? bloco.topicos : [];
      const temTopico = topicos.some((t) => normalizeNameKey(t));
      const temAula = Boolean(normalizeNameKey(bloco.aula));
      if (!temTopico && !temAula) {
        errors.push(`${rotuloBloco}: informe ao menos um tópico ou uma aula.`);
      }
      if (bloco.minutos !== undefined && !isPositiveInt(bloco.minutos)) {
        errors.push(`${rotuloBloco}: "minutos" deve ser um inteiro maior que zero.`);
      }
      if (bloco.notas !== undefined) {
        if (typeof bloco.notas !== 'string') {
          errors.push(`${rotuloBloco}: "notas" deve ser um texto.`);
        } else if (bloco.notas.length > MAX_RETA_FINAL_NOTAS_LENGTH) {
          errors.push(
            `${rotuloBloco}: "notas" deve ter no máximo ${MAX_RETA_FINAL_NOTAS_LENGTH} caracteres.`
          );
        }
      }
    });
  });

  return { valid: errors.length === 0, errors };
}

/**
 * Casa disciplinas/tópicos/aulas do payload contra os editais por nome
 * normalizado. Agrega por disciplina (nomes repetidos em dias diferentes
 * viram uma entrada só). Itens sem id serão CRIADOS na ativação — o preview
 * mostra casados × criados antes de confirmar. Função pura: não muta editais.
 */
export function matchRetaFinalToEditais(payload, editais) {
  const discIndex = new Map(); // key -> [{ discId, editalId, assuntos, aulas }]
  for (const edital of editais || []) {
    // Editais arquivados ficam fora do matching: uma disciplina homônima de um
    // concurso antigo casaria primeiro e mandaria os blocos (e as aulas novas)
    // para o edital errado.
    if (edital?.arquivado) continue;
    for (const disc of edital?.disciplinas || []) {
      const key = normalizeNameKey(disc?.nome);
      if (!key) continue;
      const assuntos = new Map();
      for (const ass of disc.assuntos || []) {
        const assKey = normalizeNameKey(ass?.nome);
        if (assKey) {
          if (!assuntos.has(assKey)) assuntos.set(assKey, []);
          assuntos.get(assKey).push(ass.id);
        }
      }
      const aulas = new Map();
      for (const aula of disc.aulas || []) {
        const aulaKey = normalizeNameKey(aula?.nome);
        if (aulaKey) {
          if (!aulas.has(aulaKey)) aulas.set(aulaKey, []);
          aulas.get(aulaKey).push(aula.id);
        }
      }
      if (!discIndex.has(key)) discIndex.set(key, []);
      discIndex.get(key).push({ discId: disc.id, editalId: edital.id, assuntos, aulas, nome: disc.nome });
    }
  }

  const byKey = new Map();
  const conflicts = [];
  for (const dia of payload?.dias || []) {
    for (const bloco of dia?.blocos || []) {
      const key = normalizeNameKey(bloco?.disciplina);
      if (!key) continue;
      let entry = byKey.get(key);
      if (!entry) {
        const candidates = discIndex.get(key) || [];
        const matched = candidates.length === 1 ? candidates[0] : null;
        if (candidates.length > 1) {
          conflicts.push({
            code: 'REFERENCIA_AMBIGUA', entity: 'disciplina', nome: String(bloco.disciplina).trim(),
            candidateIds: candidates.map((item) => item.discId).filter(Boolean).sort(),
          });
        }
        entry = {
          nome: String(bloco.disciplina).trim(),
          key,
          discId: matched?.discId || null,
          editalId: matched?.editalId || null,
          topicos: [],
          aulas: [],
          _matched: matched,
          _conflicts: [],
          _topicoKeys: new Set(),
          _aulaKeys: new Set(),
        };
        byKey.set(key, entry);
      }
      for (const topico of Array.isArray(bloco.topicos) ? bloco.topicos : []) {
        const topicoKey = normalizeNameKey(topico);
        if (!topicoKey || entry._topicoKeys.has(topicoKey)) continue;
        entry._topicoKeys.add(topicoKey);
        entry.topicos.push({
          nome: String(topico).trim(),
          key: topicoKey,
          assId: null,
        });
        const candidates = entry._matched?.assuntos.get(topicoKey) || [];
        if (candidates.length === 1) entry.topicos[entry.topicos.length - 1].assId = candidates[0] || null;
        else if (candidates.length > 1) {
          const conflict = {
            code: 'REFERENCIA_AMBIGUA', entity: 'assunto', discId: entry.discId,
            nome: String(topico).trim(), candidateIds: candidates.filter(Boolean).sort(),
          };
          entry._conflicts.push(conflict);
          conflicts.push(conflict);
        }
      }
      const aulaKey = normalizeNameKey(bloco.aula);
      if (aulaKey && !entry._aulaKeys.has(aulaKey)) {
        entry._aulaKeys.add(aulaKey);
        entry.aulas.push({
          nome: String(bloco.aula).trim(),
          key: aulaKey,
          aulaId: null,
        });
        const candidates = entry._matched?.aulas.get(aulaKey) || [];
        if (candidates.length === 1) entry.aulas[entry.aulas.length - 1].aulaId = candidates[0] || null;
        else if (candidates.length > 1) {
          const conflict = {
            code: 'REFERENCIA_AMBIGUA', entity: 'aula', discId: entry.discId,
            nome: String(bloco.aula).trim(), candidateIds: candidates.filter(Boolean).sort(),
          };
          entry._conflicts.push(conflict);
          conflicts.push(conflict);
        }
      }
    }
  }

  const disciplinas = Array.from(byKey.values()).map((entry) => ({
    nome: entry.nome,
    key: entry.key,
    discId: entry.discId,
    editalId: entry.editalId,
    topicos: entry.topicos,
    aulas: entry.aulas,
    conflicts: entry._conflicts,
  }));

  const summary = {
    disciplinasCasadas: disciplinas.filter((d) => d.discId).length,
    disciplinasCriadas: disciplinas.filter((d) => !d.discId).length,
    topicosCasados: 0,
    topicosCriados: 0,
    aulasCasadas: 0,
    aulasCriadas: 0,
  };
  for (const disc of disciplinas) {
    for (const topico of disc.topicos) {
      if (topico.assId) summary.topicosCasados++;
      else summary.topicosCriados++;
    }
    for (const aula of disc.aulas) {
      if (aula.aulaId) summary.aulasCasadas++;
      else summary.aulasCriadas++;
    }
  }

  return { disciplinas, summary, conflicts };
}

/**
 * Rótulo dos tópicos de um bloco a partir da disciplina crua (core sem
 * estado): nomes dos assuntos e aulas (🎬) na ordem do bloco, separados por
 * " · ". Ids que não existem mais na disciplina são pulados.
 */
export function getRetaFinalTopicoLabel(bloco, disc) {
  if (!bloco || !disc) return '';
  const nomes = [];
  for (const topico of bloco.topicos || []) {
    if (topico?.assId) {
      const ass = (disc.assuntos || []).find((a) => a?.id === topico.assId);
      if (ass?.nome) nomes.push(ass.nome);
    }
    if (topico?.aulaId) {
      const aula = (disc.aulas || []).find((a) => a?.id === topico.aulaId);
      if (aula?.nome) nomes.push('🎬 ' + aula.nome);
    }
  }
  return nomes.join(' · ');
}

/**
 * Categoria de um bloco para os filtros do cronograma dia a dia:
 *  - 'concluido': status concluído;
 *  - 'nao_coberto': status não coberto (fica fora do cronograma);
 *  - 'nao_alocado': projeção com capacidade explícita esgotada;
 *  - 'sem_data': projeção com data planejada ausente ou inválida;
 *  - 'futuro': pendente com data após hoje;
 *  - 'atrasado': pendente com data passada ou rolado (data !== dataOriginal);
 *  - 'hoje': pendente de hoje sem rolagem.
 * Blocos já projetados podem trazer `categoriaTemporal`; nesse caso ela é a
 * fonte imediata, sem reinterpretar a data de intenção.
 */
export function getRetaFinalBlocoFiltroCategoria(bloco, hoje) {
  if (!bloco) return 'hoje';
  if (bloco.categoriaTemporal) return bloco.categoriaTemporal;
  if (bloco.naoAlocado === true) return 'nao_alocado';
  if (bloco.status === 'concluido') return 'concluido';
  if (bloco.status === 'nao_coberto') return 'nao_coberto';
  if (bloco.data > hoje) return 'futuro';
  if (bloco.data < hoje || (bloco.dataOriginal && bloco.data !== bloco.dataOriginal)) {
    return 'atrasado';
  }
  return 'hoje';
}

const ASSOCIABLE_CAP = 30;

/**
 * Sessões do Histórico associáveis a um bloco: eventos `estudei` SEM
 * `rfBlocoId` (evento já vinculado ficaria órfão no outro bloco, reabrindo-o)
 * da mesma disciplina, ordenados por data de estudo desc, cap ~30. Recebe só
 * `state.eventos` — o arquivo não passa pelo reconcile.
 */
export function listAssociableHistoryEvents(eventos, bloco, { cap = ASSOCIABLE_CAP } = {}) {
  if (!bloco?.discId) return [];
  return (eventos || [])
    .filter(
      (ev) => ev && ev.status === 'estudei' && !ev.rfBlocoId && ev.discId === bloco.discId
    )
    .sort((a, b) =>
      String(b.dataEstudo || b.data || '').localeCompare(String(a.dataEstudo || a.data || ''))
    )
    .slice(0, cap);
}

const EVENT_TITLE_MAX = 120;

/**
 * Título do evento materializado de um bloco: "Disciplina — Tópico(s)",
 * truncado em ~120 chars. Sem tópicos resolvíveis cai no título antigo
 * "Estudar Disciplina". Determinístico: mesmo bloco+disciplina geram sempre o
 * mesmo título (o retítulo no agendador depende disso para não carimbar
 * updatedAt).
 */
export function buildRetaFinalEventTitle(bloco, disc) {
  const nome = disc?.nome || 'Disciplina';
  const label = getRetaFinalTopicoLabel(bloco, disc);
  if (!label) return `Estudar ${nome}`;
  const titulo = `${nome} — ${label}`;
  if (titulo.length <= EVENT_TITLE_MAX) return titulo;
  return titulo.slice(0, EVENT_TITLE_MAX - 1) + '…';
}

/**
 * Rolagem "empilha no dia seguinte": bloco pendente com data < hoje e sem
 * evento preservado move para HOJE (somando à carga do dia, sem deslocar o
 * resto; ordenação estável — entra depois dos blocos que já eram de hoje) e
 * incrementa `rolagens`. Pós-dataFinal vira `nao_coberto`. Idempotente e
 * NUNCA toca planejamento.updatedAt: cada dispositivo re-deriva a rolagem
 * (padrão anti ping-pong LWW de cycle-progress.js).
 * @param {object} retaFinal - state.planejamento.retaFinal (mutado in place)
 * @param {{ today: string, preservedBlocoIds?: Set<string> }} opts
 * @returns {{ changed: boolean, rolados: string[], naoCobertos: string[] }}
 */
export function rolloverRetaFinalBlocks(retaFinal, { today, preservedBlocoIds } = {}) {
  const result = { changed: false, rolados: [], naoCobertos: [] };
  if (!retaFinal || !Array.isArray(retaFinal.blocos) || !today) return result;
  const preserved = preservedBlocoIds || new Set();
  const aposDataFinal = Boolean(retaFinal.dataFinal) && today > retaFinal.dataFinal;

  const rolados = new Set();
  for (const bloco of retaFinal.blocos) {
    if (!bloco || bloco.status !== 'pendente' || bloco.arquivado === true) continue;
    if (!bloco.data || bloco.data >= today) continue;
    if (preserved.has(bloco.id)) continue;
    if (aposDataFinal) {
      bloco.status = 'nao_coberto';
      result.naoCobertos.push(bloco.id);
    } else {
      bloco.data = today;
      bloco.rolagens = (Number(bloco.rolagens) || 0) + 1;
      rolados.add(bloco.id);
      result.rolados.push(bloco.id);
    }
  }

  if (rolados.size > 0) {
    // Reordena para a rolagem "empilhar": o bloco rolado entra DEPOIS dos
    // blocos que já eram de hoje (ou anteriores), preservando a ordem relativa
    // de todo o resto.
    const fixos = retaFinal.blocos.filter((b) => !rolados.has(b?.id));
    let insertAt = 0;
    for (let i = 0; i < fixos.length; i++) {
      if (fixos[i]?.data && fixos[i].data <= today) insertAt = i + 1;
    }
    const movidos = retaFinal.blocos.filter((b) => rolados.has(b?.id));
    retaFinal.blocos = [...fixos.slice(0, insertAt), ...movidos, ...fixos.slice(insertAt)];
  }

  result.changed = result.rolados.length > 0 || result.naoCobertos.length > 0;
  return result;
}

/**
 * Reconciliação idempotente do status dos blocos com os eventos fornecidos:
 *  - bloco com evento `rfBlocoId` em `estudei` → `concluido` (inclusive se
 *    estava `nao_coberto` — estudo posterior conta);
 *  - bloco `concluido` sem evento de sustentação (sessão excluída/editada em
 *    outro dispositivo) reabre para `pendente`.
 * NÃO altera planejamento.updatedAt: o status é uma view materializada dos
 * eventos, re-derivável em cada dispositivo (anti ping-pong LWW).
 * @returns {{ changed: boolean, completed: string[], reopened: string[] }}
 */
export function reconcileRetaFinalWithEvents(plan, eventos) {
  const result = { changed: false, completed: [], reopened: [] };
  if (!plan?.ativo || plan.tipo !== 'reta_final') return result;
  const blocos = plan.retaFinal?.blocos;
  if (!Array.isArray(blocos) || blocos.length === 0) return result;

  const estudados = new Set();
  for (const ev of eventos || []) {
    if (ev?.rfBlocoId && ev.status === 'estudei') estudados.add(ev.rfBlocoId);
  }

  for (const bloco of blocos) {
    if (!bloco?.id || bloco.arquivado === true) continue;
    if (estudados.has(bloco.id)) {
      if (bloco.status !== 'concluido') {
        bloco.status = 'concluido';
        result.completed.push(bloco.id);
      }
    } else if (bloco.status === 'concluido') {
      bloco.status = 'pendente';
      result.reopened.push(bloco.id);
    }
  }

  result.changed = result.completed.length > 0 || result.reopened.length > 0;
  return result;
}

/**
 * Próximo bloco pendente do cronograma para o hero "PRÓXIMA AÇÃO" da Página
 * Inicial: primeiro pendente de hoje (ou atrasado ainda não rolado) na ordem
 * do array; senão o pendente futuro de menor data; senão null (o chamador
 * cai no fallback getNextSuggestedLesson do edital).
 */
export function getNextRetaFinalBloco(plan, today) {
  if (!plan?.ativo || plan.tipo !== 'reta_final') return null;
  let futuro = null;
  for (const bloco of plan.retaFinal?.blocos || []) {
    if (!bloco || bloco.status !== 'pendente' || !bloco.data) continue;
    if (bloco.data <= today) return bloco;
    if (!futuro || bloco.data < futuro.data) futuro = bloco;
  }
  return futuro;
}

/**
 * Resumo por disciplina até a dataFinal (substitui a Previsão de Sessões na
 * view da Reta Final): blocos/minutos totais, concluídos e restantes, além da
 * contagem de não cobertos. Blocos `nao_coberto` não entram nos restantes.
 */
export function computeRetaFinalSummary(retaFinal) {
  const summary = {
    porDisciplina: {},
    totalBlocos: 0,
    totalMinutos: 0,
    minutosConcluidos: 0,
    minutosRestantes: 0,
    naoCobertos: 0,
  };
  if (!retaFinal || !Array.isArray(retaFinal.blocos)) return summary;

  for (const bloco of retaFinal.blocos) {
    if (!bloco) continue;
    const minutos = Math.max(0, Math.round(Number(bloco.minutos) || 0));
    summary.totalBlocos++;
    summary.totalMinutos += minutos;
    const discId = bloco.discId || '_sem_disciplina';
    if (!summary.porDisciplina[discId]) {
      summary.porDisciplina[discId] = {
        blocos: 0,
        blocosConcluidos: 0,
        minutos: 0,
        minutosConcluidos: 0,
        minutosRestantes: 0,
      };
    }
    const disc = summary.porDisciplina[discId];
    disc.blocos++;
    disc.minutos += minutos;
    if (bloco.status === 'concluido') {
      disc.blocosConcluidos++;
      disc.minutosConcluidos += minutos;
      summary.minutosConcluidos += minutos;
    } else if (bloco.status === 'nao_coberto') {
      summary.naoCobertos++;
    } else {
      disc.minutosRestantes += minutos;
      summary.minutosRestantes += minutos;
    }
  }

  return summary;
}

/**
 * Dias entre `hojeStr` e `alvoStr` (YYYY-MM-DD), arredondando para cima e com
 * piso em 0 (datas passadas → 0). Mesmo cálculo do countdown da Página Inicial
 * (home-view). Datas inválidas → 0.
 */
function diasAte(hojeStr, alvoStr) {
  if (!DATE_RE.test(String(hojeStr || '')) || !DATE_RE.test(String(alvoStr || ''))) return 0;
  const hoje = new Date(hojeStr + 'T00:00:00');
  const alvo = new Date(alvoStr + 'T00:00:00');
  const diff = Math.ceil((alvo - hoje) / (1000 * 60 * 60 * 24));
  return Math.max(0, diff);
}

/**
 * Métricas do cabeçalho da Reta Final (os 4 KPIs da view): reusa
 * `computeRetaFinalSummary` e deriva percentual de conclusão, dias para a prova
 * e ritmo necessário. Pura: recebe `hoje` e `dataProva` — não lê state.
 *  - `diasParaProva`: dias até `dataProva` (cai em `dataFinal` se ausente).
 *  - `ritmoMinutosPorDia`: minutos restantes / dias até `dataFinal` (mín. 1 dia,
 *    para não dividir por zero no último dia).
 * @param {object} retaFinal - state.planejamento.retaFinal
 * @param {{ hoje: string, dataProva?: string|null }} opts
 */
export function computeRetaFinalHeaderMetrics(retaFinal, { hoje, dataProva } = {}) {
  const summary = computeRetaFinalSummary(retaFinal);
  const dataFinal = retaFinal?.dataFinal || null;

  let blocosConcluidos = 0;
  for (const stats of Object.values(summary.porDisciplina)) {
    blocosConcluidos += stats.blocosConcluidos;
  }
  const totalBlocos = summary.totalBlocos;
  const percConcluido = totalBlocos > 0 ? Math.round((blocosConcluidos / totalBlocos) * 100) : 0;

  const diasParaProva = diasAte(hoje, dataProva || dataFinal);
  const diasAteDataFinal = diasAte(hoje, dataFinal);
  const ritmoMinutosPorDia = summary.minutosRestantes / Math.max(1, diasAteDataFinal);

  return {
    blocosConcluidos,
    totalBlocos,
    percConcluido,
    diasParaProva,
    minutosRestantes: summary.minutosRestantes,
    minutosConcluidos: summary.minutosConcluidos,
    totalMinutos: summary.totalMinutos,
    diasAteDataFinal,
    ritmoMinutosPorDia,
  };
}
