// Evals de roteamento do Forge (P25, critério 2; forma de ref:addyosmani__agent-skills/scripts/run-evals.js): cada pedido de
// evals/casos.json deve chegar à skill ou ao papel certo. Os alvos são as skills do plugin (skills/*/SKILL.md) e os papéis
// (modelos/.claude/agents/*.md e observatorio/*.md), pelo `name` e a `description` do frontmatter.
//
//   node evals/correr.mjs --sem-modelo [--atualizar] [--raiz <pasta>]
//   node evals/correr.mjs --com-modelo --orcamento <USD> [--modelo <nome>] [--atualizar] [--raiz <pasta>]
//
// --sem-modelo (determinístico; o da CI): TF-IDF com cosseno entre o pedido e cada alvo (o nome conta a dobrar). Um positivo
//   ({ id, pedido, espera }) é certo com o alvo em 1.º lugar e erro fora dos 3 primeiros; um negativo ({ id, pedido, nao, dono })
//   é certo quando o `nao` não fica em 1.º e o `dono` fica à frente dele, e erro com o `nao` em 1.º. Cada alvo tem no mínimo
//   3 positivos e 2 negativos.
// --com-modelo (só à mão, nunca na CI): UMA chamada `claude -p` com --max-budget-usd = o orçamento, que tem de ser > 0 e ≤ o
//   teto do perfil do responsável (teto_de_prova.usd_por_corrida_evals; neutro 0), no máximo 1 USD por corrida. Sem isso, sai 2
//   antes de qualquer chamada. Um positivo é certo com a escolha = espera; um negativo exige o dono, que precisa ser um alvo válido.
// Ratchet (evals/linha-de-base.json, uma secção por modo): a pontuação (% de casos certos) e o número de casos certos nunca
//   descem. --atualizar grava o resultado só se nenhum dos dois descer (a linha de base só sobe).
//
// Saída: 0 passou; 1 erro, cobertura em falta ou abaixo da linha de base; 2 uso errado ou chamada paga recusada.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { claude } from './claude.mjs';
import { lerPerfil } from '../nucleo/perfil.mjs';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TETO_POR_CORRIDA = 1; // USD (PLANO, P25)
const TOP_K = 3;
const MIN_POSITIVOS = 3;
const MIN_NEGATIVOS = 2;
class ErroUso extends Error {}

// --- texto: minúsculas, sem acentos, sem marcadores {{…}}, sem palavras vazias, com um radical leve do português ---
const VAZIAS = new Set('a o as os um uma uns umas de do da dos das em no na nos nas ao aos para por pelo pela com sem que se e ou mas este esta isto esse essa isso aquele me meu minha teu tua seu sua eu tu ele ela nos vos lhe ja nao sim mais muito quero preciso podes pode faz faca favor use quando ha tem'.split(' '));
const SUFIXOS = ['acoes', 'acao', 'mente', 'ador', 'edor', 'ando', 'endo', 'indo', 'ar', 'er', 'ir', 'ado', 'ido', 'os', 'as', 'es', 'o', 'a', 'e', 's'];
function radical(t) {
  for (const s of SUFIXOS) if (t.length - s.length >= 4 && t.endsWith(s)) return t.slice(0, -s.length);
  return t;
}
export const fichas = (texto) =>
  texto
    .replace(/\{\{[^}]*\}\}/g, ' ')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => (t.length > 2 || t === 'ci' || t === 'pr') && !VAZIAS.has(t))
    .map(radical);

const frequencias = (ts) => ts.reduce((m, t) => m.set(t, (m.get(t) ?? 0) + 1), new Map());
function cosseno(a, b) {
  let dot = 0, na = 0, nb = 0;
  for (const [t, w] of a) {
    na += w * w;
    dot += w * (b.get(t) ?? 0);
  }
  for (const w of b.values()) nb += w * w;
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}
export function ordenador(alvos) {
  const docs = alvos.map((x) => { const n = fichas(x.nome.replace(/-/g, ' ')); return [x.nome, frequencias([...n, ...n, ...fichas(x.descricao)])]; });
  const df = new Map();
  for (const [, tf] of docs) for (const t of tf.keys()) df.set(t, (df.get(t) ?? 0) + 1);
  const idf = (t) => Math.log(1 + docs.length / (1 + (df.get(t) ?? 0)));
  const vetor = (tf) => new Map([...tf].map(([t, f]) => [t, f * idf(t)]));
  const vetores = docs.map(([nome, tf]) => [nome, vetor(tf)]);
  return (pedido) => {
    const p = vetor(frequencias(fichas(pedido)));
    return vetores.map(([nome, v]) => ({ nome, nota: cosseno(p, v) })).sort((a, b) => b.nota - a.nota || a.nome.localeCompare(b.nome));
  };
}

// --- alvos e casos ---
function frontmatter(texto) {
  const m = texto.replace(/\r\n/g, '\n').match(/^---\n([\s\S]*?)\n---/);
  if (!m) return {};
  const campo = (k) => m[1].match(new RegExp(`^${k}:\\s*(.+)$`, 'm'))?.[1].trim();
  return { nome: campo('name'), descricao: campo('description') };
}
export function lerAlvos(raiz) {
  const ficheiros = [];
  const pasta = (p, f) => (existsSync(join(raiz, p)) ? readdirSync(join(raiz, p)).sort().map(f).filter(Boolean) : []);
  ficheiros.push(...pasta('skills', (d) => (existsSync(join(raiz, 'skills', d, 'SKILL.md')) ? join('skills', d, 'SKILL.md') : null)));
  for (const p of [join('modelos', '.claude', 'agents'), 'observatorio']) ficheiros.push(...pasta(p, (f) => (f.endsWith('.md') ? join(p, f) : null)));
  return ficheiros.map((f) => ({ ficheiro: f, ...frontmatter(readFileSync(join(raiz, f), 'utf8')) })).filter((x) => x.nome && x.descricao);
}
const lerJson = (f) => JSON.parse(readFileSync(f, 'utf8'));

// --- os dois modos: cada um devolve { certos, total, erros[] } ---
function semModelo(alvos, casos) {
  const ordena = ordenador(alvos);
  const erros = [];
  let certos = 0;
  for (const c of casos) {
    const r = ordena(c.pedido);
    const pos = (n) => r.findIndex((x) => x.nome === n && x.nota > 0);
    if (c.espera) {
      const i = pos(c.espera);
      if (i === 0) certos++;
      else if (i < 0 || i >= TOP_K) erros.push(`${c.id}: «${c.espera}» ${i < 0 ? 'sem nenhuma palavra em comum com o pedido' : `em ${i + 1}.º lugar (fora dos ${TOP_K} primeiros)`}: "${c.pedido}" (1.º: ${r[0].nome})`);
      else console.log(`  ·  ${c.id}: «${c.espera}» em ${i + 1}.º lugar (1.º: ${r[0].nome}): "${c.pedido}"`);
    } else {
      const emPrimeiro = r[0].nome === c.nao && r[0].nota > 0;
      const iDono = pos(c.dono), iNao = r.findIndex((x) => x.nome === c.nao);
      if (emPrimeiro) erros.push(`${c.id}: «${c.nao}» em 1.º lugar num pedido que não é dele: "${c.pedido}" (o dono é ${c.dono})`);
      else if (iDono === 0 && iDono < iNao) certos++;
      else console.log(`  ·  ${c.id}: o dono «${c.dono}» não é o primeiro à frente de «${c.nao}»: "${c.pedido}"`);
    }
  }
  return { certos, total: casos.length, erros };
}

function comModelo(alvos, casos, { orcamento, modelo, env }) {
  const pedido = [
    'Para cada pedido, escolhe o alvo (skill ou papel) que o deve tratar, só pelo nome e pela descrição. Responde só com um objeto JSON { "<id>": "<nome do alvo>" }, sem mais texto.',
    '', 'Alvos:', ...alvos.map((a) => `- ${a.nome}: ${a.descricao.replace(/\{\{[^}]*\}\}/g, 'o projeto')}`),
    '', 'Pedidos:', ...casos.map((c) => `- ${c.id}: ${c.pedido}`),
  ].join('\n');
  const x = claude(['-p', '--output-format', 'json', '--max-budget-usd', String(orcamento), '--model', modelo], { env, input: pedido });
  if (x.error || x.status !== 0) throw new Error(`claude -p saiu com ${x.error?.message ?? x.status}: ${`${x.stderr ?? ''}${x.stdout ?? ''}`.trim().split('\n').slice(-1)[0]}`);
  const saida = JSON.parse(x.stdout);
  const json = String(saida.result ?? '').match(/\{[\s\S]*\}/)?.[0];
  let escolhas;
  try { escolhas = JSON.parse(json); } catch { escolhas = null; }
  if (!escolhas || typeof escolhas !== 'object') throw new Error(`resposta do modelo sem o JSON das escolhas: ${String(saida.result ?? '').slice(0, 200)}`);
  let certos = 0;
  const erros = [];
  for (const c of casos) {
    const e = Object.hasOwn(escolhas, c.id) ? escolhas[c.id] : undefined;
    const esperado = c.espera ?? c.dono;
    if (!alvos.some((a) => a.nome === e)) erros.push(c.id + ': escolha ausente ou fora dos alvos válidos');
    else if (e === esperado) certos++;
    if (e !== esperado) console.log('  ·  ' + c.id + ': esperado ' + esperado + ', recebido ' + JSON.stringify(e));
  }
  console.log(`custo: ${saida.total_cost_usd ?? '?'} USD (orçamento ${orcamento} USD)`);
  return { certos, total: casos.length, erros };
}

function cobertura(alvos, casos) {
  const nomes = new Set(alvos.map((a) => a.nome));
  const erros = [];
  for (const c of casos) for (const n of [c.espera, c.nao, c.dono].filter(Boolean)) if (!nomes.has(n)) erros.push(`${c.id}: o alvo «${n}» não existe`);
  for (const a of alvos) {
    const p = casos.filter((c) => c.espera === a.nome).length, n = casos.filter((c) => c.nao === a.nome).length;
    if (p < MIN_POSITIVOS || n < MIN_NEGATIVOS) erros.push(`${a.nome}: ${p} positivos e ${n} negativos (mínimo ${MIN_POSITIVOS} e ${MIN_NEGATIVOS}) em evals/casos.json`);
  }
  return erros;
}

// a guarda das chamadas pagas: tudo antes de qualquer chamada
function orcamentoAutorizado(o, env) {
  if (env.CI === 'true' || env.CI === '1' || env.GITHUB_ACTIONS === 'true') throw new ErroUso('o modo com modelo corre só à mão, nunca na CI. Correção: --sem-modelo');
  const usd = Number(o.orcamento);
  if (o.orcamento === undefined || !Number.isFinite(usd) || usd <= 0) throw new ErroUso('o modo com modelo precisa de --orcamento <USD> maior que 0 (uma chamada paga só com orçamento autorizado)');
  const teto = Math.min(lerPerfil({ env }).perfil.teto_de_prova?.usd_por_corrida_evals ?? 0, TETO_POR_CORRIDA);
  if (usd > teto) throw new ErroUso(`o orçamento ${usd} USD está acima do teto de ${teto} USD (teto_de_prova.usd_por_corrida_evals do perfil do responsável, no máximo ${TETO_POR_CORRIDA} USD por corrida). Correção: baixe o --orcamento ou suba o teto no perfil`);
  return usd;
}

export function main(argv, { env = process.env, escrever = (t) => process.stdout.write(t), erro = (t) => process.stderr.write(t) } = {}) {
  const o = { raiz: RAIZ, modelo: 'haiku' };
  try {
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (a === '--sem-modelo' || a === '--com-modelo') {
        if (o.modo) throw new ErroUso('escolha um só modo: --sem-modelo ou --com-modelo');
        o.modo = a.slice(2);
      } else if (a === '--atualizar') o.atualizar = true;
      else if (['--raiz', '--orcamento', '--modelo'].includes(a) && argv[i + 1] !== undefined) o[a.slice(2)] = argv[++i];
      else throw new ErroUso(`argumento desconhecido: ${a}`);
    }
    if (!o.modo) throw new ErroUso('escolha o modo: --sem-modelo (o da CI) ou --com-modelo --orcamento <USD>');
    const orcamento = o.modo === 'com-modelo' ? orcamentoAutorizado(o, env) : null;
    const raiz = resolve(o.raiz);
    const alvos = lerAlvos(raiz);
    const { casos } = lerJson(join(raiz, 'evals', 'casos.json'));
    const fLinha = join(raiz, 'evals', 'linha-de-base.json');
    const linha = existsSync(fLinha) ? lerJson(fLinha) : { versao: 1, sem_modelo: null, com_modelo: null };
    const chave = o.modo.replace('-', '_');
    escrever(`evals de roteamento (${o.modo}): ${alvos.length} alvos, ${casos.length} casos\n`);
    const erros = cobertura(alvos, casos);
    const r = o.modo === 'sem-modelo' ? semModelo(alvos, casos) : comModelo(alvos, casos, { orcamento, modelo: o.modelo, env });
    erros.push(...r.erros);
    const pontuacao = r.total ? Math.round((r.certos / r.total) * 1000) / 10 : 0;
    const base = linha[chave];
    escrever(`pontuação: ${pontuacao}% (${r.certos}/${r.total} casos certos); ${base ? `linha de base: ${base.pontuacao}% (${base.certos})` : `sem linha de base ${o.modo === 'sem-modelo' ? 'sem modelo' : 'com modelo'}`}\n`);
    const desceu = [];
    if (base && pontuacao < base.pontuacao) desceu.push(`pontuação ${pontuacao}% abaixo da linha de base (${base.pontuacao}%)`);
    if (base && r.certos < base.certos) desceu.push(`casos certos desceram de ${base.certos} para ${r.certos}`);
    if (o.atualizar) {
      if (desceu.length || erros.length) erros.push(`a linha de base só sobe: não gravada (${[...desceu, ...(erros.length ? ['há erros'] : [])].join('; ')})`);
      else {
        writeFileSync(fLinha, `${JSON.stringify({ ...linha, [chave]: { pontuacao, certos: r.certos, total: r.total } }, null, 2)}\n`);
        escrever(`linha de base gravada em evals/linha-de-base.json (${chave})\n`);
      }
    } else {
      erros.push(...desceu);
      if (!base && o.modo === 'sem-modelo') erros.push('sem linha de base sem modelo em evals/linha-de-base.json. Correção: corra com --atualizar para a criar');
    }
    for (const e of erros) escrever(`  ✗  ${e}\n`);
    escrever(erros.length ? 'FALHOU\n' : 'PASSOU\n');
    return erros.length ? 1 : 0;
  } catch (e) {
    erro(`${e instanceof ErroUso ? 'uso' : 'erro'}: ${e.message}\n`);
    return e instanceof ErroUso ? 2 : 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
