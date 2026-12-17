// P18 (critério 1): os modelos de texto que o forge init instala (`modelos/AGENTS.md`, `CLAUDE.md`, `constituicao.md`, `docs/agents/`).
// Oráculos fechados:
//   1. cada script ou comando citado existe: `forge/<x>` → `nucleo/<x>` (ou um dos ficheiros que o forge init escreve em forge/);
//      `node <caminho>` só sob `forge/`; `forge <comando>` → um comando do bin/forge.mjs; nenhum `.ps1`;
//   2. cada marcador `{{fonte:caminho}}` está na lista `modelos/marcadores.json`, e cada entrada da lista aponta para um escalar do
//      esquema da configuração ou do perfil do responsável, com valor por omissão ou texto `sem_valor` (critério 4: nenhum marcador por resolver);
//   3. nenhum termo da lista «Reprova» do P18 (regras do projeto de origem, pessoa, slug, caminho da máquina, e-mail, nome de modelo)
//      aparece nos modelos: os termos do verificar-especificos, as regras do verificar-dados-pessoais e a lista fechada EXTRA abaixo,
//      cada termo da EXTRA com o seu caso no corpus.
// Os literais proibidos montam-se por partes (j) para este ficheiro não ser apanhado pelos próprios verificadores. Os oráculos 1 e 3
// vivem em apoio/oraculos-de-texto.mjs (os guias do P23 e o observador do P24 usam os mesmos).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { ESQUEMA_CONFIG, validarConfig } from '../config.mjs';
import { Uso as UsoMv, lerArgs, recusaDaCombinacao, regrasDe } from '../motor/merge-verificado.mjs';
import { NEUTRO } from '../perfil.mjs';
import { ACOES } from '../../bin/forge.mjs';
import { COMANDOS, EXTRA, GERADOS, RAIZ, citacoes, j, problemasDeCitacao, termosProibidos } from './apoio/oraculos-de-texto.mjs';

const MODELOS = join(RAIZ, 'modelos');
const posix = (p) => p.split('\\').join('/');

function todos(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? todos(join(dir, e.name)) : [join(dir, e.name)]));
}
// os modelos de texto (marcadores.json é a lista, não um modelo; os .json de dados não citam nada)
const FICHEIROS = todos(MODELOS)
  .map((f) => posix(relative(MODELOS, f)))
  .filter((f) => f !== 'marcadores.json')
  .sort();
const ler = (f) => readFileSync(join(MODELOS, f), 'utf8');
const MDS = FICHEIROS.filter((f) => f.endsWith('.md'));

// ---- 1. citações (oráculo em apoio/oraculos-de-texto.mjs, partilhado com os guias e o observador) --------------------------------
test('o oráculo das citações lê o bin/forge.mjs real e apanha o que não existe', () => {
  assert.deepEqual([...COMANDOS].sort(), ['aterrar', 'doctor', 'fila', 'init', 'memoria', 'pre-entrega', 'sync-hooks', 'update']); // P21: o subcomando sync-hooks; P22: o aterrar; v2.1.0: a fila e a pre-entrega
  assert.deepEqual(GERADOS, ['VERSAO', 'MANIFESTO.json']);
  assert.deepEqual(problemasDeCitacao('`node forge/continuidade/checkpoint.mjs "x"`, `forge memoria`, `forge/VERSAO`, `.forge/lotes-prontos.json`'), []);
  assert.deepEqual(problemasDeCitacao('`node base/forge/motor/risco.mjs verificar "$BASE_SHA" "$HEAD_SHA"`'), []);
  for (const [texto, esperado] of [
    ['`node forge/motor/merge-inventado.mjs a b`', 'forge/motor/merge-inventado.mjs não existe'],
    ['`node base/forge/motor/merge-inventado.mjs a b`', 'forge/motor/merge-inventado.mjs não existe'],
    ['`forge inexistente`', 'forge inexistente: comando'],
    [j('`node plat', 'form/scripts/x.mjs`'), 'só se citam scripts do núcleo'],
    ['`node base/outro/x.mjs`', 'só se citam scripts do núcleo'],
    ['corre `suite.ps1 -Continuar`', 'suite.ps1: os scripts do Forge são em Node'],
    ['pelo `merge-verificado.mjs <origem> <destino>`', 'merge-verificado.mjs: script sem o caminho instalado'],
    ['as suítes de `afetadas.mjs --base`', 'afetadas.mjs: script sem o caminho instalado'],
  ]) {
    const p = problemasDeCitacao(texto);
    assert.ok(p.length >= 1, texto);
    assert.ok(p.some((x) => x.includes(esperado)), `${texto} → ${p.join(' | ')}`);
  }
});

test('cada script ou comando citado nos modelos existe em nucleo/ ou bin/', () => {
  const todosOsProblemas = FICHEIROS.flatMap((f) => problemasDeCitacao(ler(f)).map((p) => `${f}: ${p}`));
  assert.deepEqual(todosOsProblemas, []);
  // não vácuo: os modelos citam de facto scripts e comandos do núcleo
  const ag = citacoes(ler('AGENTS.md'));
  assert.ok(new Set(ag.forge).size >= 6, `AGENTS.md cita só ${new Set(ag.forge).size} ficheiros de forge/`);
  assert.ok(ag.cli.includes('memoria'), 'AGENTS.md cita o forge memoria');
});

// ---- 2. marcadores -----------------------------------------------------------------------------------------------------------------
const LISTA = JSON.parse(readFileSync(join(MODELOS, 'marcadores.json'), 'utf8')).marcadores;
const CONHECIDOS = new Set(LISTA.map((m) => m.marcador));
const MARCADOR = /\{\{([^{}]*)\}\}/g;
// campos do perfil que nunca entram em ficheiros versionados (pessoa, conta, pastas e portas da máquina: ADR-0014)
const PESSOAIS = /^responsavel:(?:nome|gh\.|pastas\.|disco\.|kit_portao|portas_proibidas|ci\.runner|pesados_max)/;
const ESCALAR = new Set(['string', 'number', 'integer', 'boolean']);

function propriedade(esquema, caminho) {
  let no = esquema;
  let obrigatorio = true;
  for (const k of caminho.split('.')) {
    const p = no.properties?.[k];
    if (!p) return null;
    obrigatorio &&= (no.required ?? []).includes(k);
    no = p;
  }
  return { no, obrigatorio };
}
const escalar = (p) => p.enum !== undefined || p.const !== undefined || [p.type].flat().every((t) => ESCALAR.has(t) || t === 'null');
const noNeutro = (caminho) => caminho.split('.').reduce((o, k) => (o && typeof o === 'object' && k in o ? o[k] : undefined), NEUTRO);

test('cada entrada da lista de marcadores aponta para um escalar com valor ou texto sem_valor', () => {
  assert.equal(CONHECIDOS.size, LISTA.length, 'marcadores repetidos na lista');
  for (const m of LISTA) {
    assert.match(m.marcador, /^(config|responsavel):[a-z_]+(\.[a-z_]+)*$/, m.marcador);
    assert.doesNotMatch(m.marcador, PESSOAIS, `${m.marcador}: dado da pessoa ou da máquina num ficheiro versionado`);
    assert.ok(m.descricao, `${m.marcador} sem descricao`);
    const [fonte, caminho] = m.marcador.split(':');
    if (fonte === 'config') {
      const p = propriedade(ESQUEMA_CONFIG, caminho);
      assert.ok(p, `${m.marcador}: não existe no forge.config.schema.json`);
      assert.ok(escalar(p.no), `${m.marcador}: não é um escalar`);
      assert.ok(p.no.default !== undefined || p.obrigatorio || m.sem_valor, `${m.marcador}: sem default nem sem_valor`);
    } else {
      const v = noNeutro(caminho);
      assert.notEqual(v, undefined, `${m.marcador}: não existe no perfil do responsável (NEUTRO)`);
      assert.ok(v === null || typeof v !== 'object', `${m.marcador}: não é um escalar`);
      assert.ok(v !== null || m.sem_valor, `${m.marcador}: o NEUTRO tem null e falta sem_valor`);
    }
  }
});

// os modelos do observatório opcional (P24) renderizam-se com a mesma lista, mas só se instalam com o observatório ligado
const DO_OBSERVATORIO = todos(join(RAIZ, 'observatorio')).map((f) => posix(relative(MODELOS, f))).sort();

test('cada marcador dos modelos está na lista dos conhecidos, e cada conhecido é usado', () => {
  const usados = new Set();
  const maus = [];
  assert.deepEqual(DO_OBSERVATORIO, ['../observatorio/LEIAME.md', '../observatorio/observador.md']);
  for (const f of [...FICHEIROS, ...DO_OBSERVATORIO]) {
    const texto = ler(f).replace(ACOES, ''); // as expressões do GitHub Actions (o workflow da suíte, P13) não são marcadores
    for (const [, nome] of texto.matchAll(MARCADOR)) (CONHECIDOS.has(nome) ? usados : { add: () => maus.push(`${f}: {{${nome}}} desconhecido`) }).add(nome);
    const resto = texto.replace(MARCADOR, '');
    if (/\{\{|\}\}/.test(resto)) maus.push(`${f}: chavetas de marcador mal formadas`);
  }
  assert.deepEqual(maus, []);
  assert.deepEqual(LISTA.map((m) => m.marcador).filter((m) => !usados.has(m)), [], 'marcadores na lista que nenhum modelo usa');
});

// ---- 3. nada do projeto de origem, da pessoa ou da máquina (lista EXTRA e termosProibidos em apoio/oraculos-de-texto.mjs) --------
test('cada termo da lista EXTRA apanha o seu caso, e termosProibidos apanha nomes proibidos e dados pessoais', () => {
  for (const t of EXTRA) assert.ok(t.re.test(t.caso), `${t.id} não apanha «${t.caso}»`);
  assert.ok(termosProibidos(j('com Son', 'net 5.5')).some((a) => a.endsWith('nome-de-modelo')));
  assert.ok(termosProibidos(j('peças em PT', '-PT')).some((a) => a.endsWith('lingua-fixa')));
  assert.ok(termosProibidos(j('em E', ':\\Dados\\x')).some((a) => a.endsWith('caminho-windows')));
  assert.ok(termosProibidos(j('fala com alguem', '@exemplo-real.pt')).some((a) => a.endsWith('email')));
  assert.deepEqual(termosProibidos('Os PRs como `#42`, a issue `#N` e o `{{config:achados.rotulo}}`.'), []);
});

test('nenhum termo da «Reprova» do P18 aparece nos modelos', () => {
  assert.ok(FICHEIROS.length >= 8, `só ${FICHEIROS.length} modelos lidos`);
  const achados = FICHEIROS.flatMap((f) => termosProibidos(ler(f)).map((a) => `${f}:${a}`));
  assert.deepEqual(achados, []);
});

// ---- 4. forma de cada modelo -------------------------------------------------------------------------------------------------------
test('o AGENTS.md descreve o fluxo pela ordem: pedido → issue → Spec Kit → prototype → implement-spec → merge verificado → fecho do lote', () => {
  const t = ler('AGENTS.md');
  const inicio = t.indexOf('### Orquestrador');
  assert.ok(inicio > 0, 'falta a secção do orquestrador');
  let i = inicio;
  for (const passo of ['Pedido → issue', '`to-tickets`', '`speckit-specify`', '`speckit-plan`', '`speckit-tasks`', '`prototype`', '`implement-spec`', 'merge verificado', 'Fecho do lote', '`code-review`', '`ponytail-review`', '`speckit-converge`', 'suíte completa 1×']) {
    const k = t.indexOf(passo, i);
    assert.ok(k >= i, `«${passo}» falta ou está fora de ordem`);
    i = k;
  }
  for (const s of ['### Implementador', '`tdd`', '`ponytail`', '`speckit-implement`', '### Ficam sempre', '### Papéis', '## Agent skills', 'docs/agents/issue-tracker.md', 'docs/agents/triage-labels.md', 'docs/agents/domain.md']) assert.ok(t.includes(s), `AGENTS.md sem ${s}`);
});

test('o CLAUDE.md importa o AGENTS.md e não repete o fluxo', () => {
  const t = ler('CLAUDE.md');
  assert.equal(t.split(/\r?\n/)[0], '@AGENTS.md');
  assert.ok(!t.includes('implement-spec'), 'o fluxo fica só no AGENTS.md');
});

test('a constituição tem só os 6 princípios do método', () => {
  const t = ler('constituicao.md');
  const principios = [...t.matchAll(/^### ([IVX]+)\. (.+)$/gm)].map((m) => `${m[1]}. ${m[2]}`);
  assert.deepEqual(principios, [
    'I. O ticket é a spec, as tasks e a issue com bloqueios',
    'II. Testes primeiro, nos seams do plano',
    'III. O mínimo que cumpre',
    'IV. Páginas novas com protótipo',
    'V. Recursos da máquina',
    'VI. Revisão no fim do lote',
  ]);
  assert.ok(t.includes('speckit-constitution'), 'diz que a constituição do projeto se escreve com a speckit-constitution');
});

// ---- 5. agentes e o espelho do Codex (critério 2; ADR-0016, ADR-0017) -------------------------------------------------------------
// O espelho em .codex/agents/ é gerado a partir de .claude/agents/ (ADR-0016) e fica versionado em modelos/ (brief do P18): o teste
// confere que o ficheiro versionado é byte a byte o que o gerador produz. O Codex não leva a chave `model` (o formato que a aceita
// não está confirmado e `inherit` só é conhecido no Claude Code): o marcador do modelo do papel vai no preâmbulo das instruções.
const PAPEL_DO_AGENTE = { desenvolvedor: 'implementador', merge: 'merge' };

export function frontmatter(md) {
  const m = md.replace(/\r\n/g, '\n').match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!m) return null;
  const campos = Object.fromEntries(m[1].split('\n').map((l) => [l.slice(0, l.indexOf(':')).trim(), l.slice(l.indexOf(':') + 1).trim()]));
  return { campos, corpo: m[2] };
}

export function espelhoCodex(md) {
  const f = frontmatter(md);
  if (!f) throw new Error('agente sem frontmatter');
  const { name, description, model } = f.campos;
  const corpo = f.corpo.trimEnd();
  if (corpo.includes("'''")) throw new Error(`${name}: o corpo tem ''' (fecharia a string do TOML)`);
  return [
    `name = ${JSON.stringify(name.replace(/-/g, '_'))}`,
    `description = ${JSON.stringify(description)}`,
    "developer_instructions = '''",
    `Equivalente Codex de \`.claude/agents/${name}.md\`, gerado a partir dele: o mesmo papel e as mesmas regras. Lá, o modelo do papel vem do \`forge.config.json\` (\`${model}\`); aqui vale o modelo da sessão do Codex. Onde o texto citar ferramentas do Claude Code (Skill, Agent), usa as equivalentes do Codex; as skills seguem-se lendo o \`SKILL.md\` de cada uma.`,
    '',
    corpo,
    "'''",
    '',
  ].join('\n');
}

const AGENTES = FICHEIROS.filter((f) => f.startsWith('.claude/agents/'));
const ESPELHOS = FICHEIROS.filter((f) => f.startsWith('.codex/agents/'));
const lerLF = (f) => ler(f).replace(/\r\n/g, '\n');

test('os agentes desenvolvedor e merge têm o modelo do papel por marcador da configuração, nunca um nome fixo', () => {
  assert.deepEqual(AGENTES, ['.claude/agents/desenvolvedor.md', '.claude/agents/merge.md']);
  for (const f of AGENTES) {
    const { campos, corpo } = frontmatter(ler(f));
    const nome = f.slice('.claude/agents/'.length, -'.md'.length);
    assert.equal(campos.name, nome, `${f}: name`);
    assert.ok(campos.description.length > 40, `${f}: sem descrição do papel`);
    assert.equal(campos.model, `{{config:modelos.${PAPEL_DO_AGENTE[nome]}}}`, `${f}: o modelo vem do marcador do papel`);
    assert.ok(!('effort' in campos) && !('tools' in campos), `${f}: esforço e ferramentas não têm chave na configuração`);
    for (const s of ['## Regras permanentes', '## Ao terminar', '.env']) assert.ok(corpo.includes(s), `${f}: sem ${s}`);
  }
});

test('o espelho do Codex é o que o gerador produz a partir de cada agente: mesmo papel, mesmas regras, modelo por marcador', () => {
  assert.deepEqual(ESPELHOS, AGENTES.map((f) => `.codex/agents/${f.slice('.claude/agents/'.length, -'.md'.length).replace(/-/g, '_')}.toml`));
  for (const f of AGENTES) {
    const espelho = `.codex/agents/${frontmatter(ler(f)).campos.name.replace(/-/g, '_')}.toml`;
    assert.equal(lerLF(espelho), espelhoCodex(ler(f)), `${espelho} divergiu de ${f}: gere-o de novo com o espelhoCodex`);
    const t = lerLF(espelho);
    assert.doesNotMatch(t, /^model\s*=/m, `${espelho}: o Codex não leva a chave model`);
    assert.ok(t.includes(frontmatter(ler(f)).campos.model), `${espelho}: o marcador do modelo do papel`);
  }
  // o oráculo apanha a divergência: uma regra a menos no espelho, um papel diferente
  const md = ler('.claude/agents/desenvolvedor.md');
  const certo = espelhoCodex(md);
  assert.notEqual(certo.replace('nunca leias nenhum `.env`', ''), certo);
  assert.notEqual(espelhoCodex(md.replace('name: desenvolvedor', 'name: outro')), certo);
  assert.throws(() => espelhoCodex(md + "\n'''\n"), /fecharia a string/);
});

test('o renderizar do forge init troca cada marcador (0 fica 0, null fica sem_valor) e nunca deixa um por resolver', async () => {
  const { renderizar } = await import('../../bin/forge.mjs');
  const lista = LISTA;
  const config = { projeto: { nome: 'p' }, modelos: {} };
  const perfil = structuredClone(NEUTRO);
  assert.equal(renderizar('`{{responsavel:teto_de_prova.usd_por_ticket}}`', { config, perfil, lista }), '`0`');
  assert.equal(renderizar('{{config:modelos.merge}} {{responsavel:escrita.skill}}', { config, perfil, lista }), 'inherit nenhuma');
  assert.equal(renderizar('# {{config:projeto.nome}}\r\n', { config, perfil, lista }), '# p\n');
  assert.throws(() => renderizar('{{config:nao.existe}}', { config, perfil, lista }), /desconhecido/);
  assert.throws(() => renderizar('{{config:ramos.principal}}', { config, perfil, lista }), /sem valor nem sem_valor/);
  assert.throws(() => renderizar('a }} b', { config, perfil, lista }), /por resolver/);
});

// ---- achados da revisão do README (2.0.3) --------------------------------------------------------------------------------------------
// 5. O processo do orquestrador mandava fazer TODO o merge com `--aplicar`, incluindo lote → principal, que o merge verificado recusa (saída 2).
// Oráculo: cada invocação do merge verificado citada nos modelos passa pelo parser (lerArgs) e pelas recusas de combinação
// (recusaDaCombinacao) do próprio script, para cada direção que a mesma linha lhe atribui («ticket → lote», …); uma linha sem direção vale
// para todas (origem e destino em ticket, lote e principal). As opções soltas da secção «Merge verificado» (`--x`) passam também, juntas ao
// merge de um ticket no lote com --aplicar.
const R_MV = regrasDe(validarConfig({ versao: 1, projeto: { nome: 't' }, perfil_stack: 't' }));
const RAMO = { ticket: 't-1', lote: `${R_MV.config.ramos.prefixo_lote}x`, principal: R_MV.principal };
const TIPOS = Object.keys(RAMO);
const FIXOS = { '<ticket>': 'ticket', '<lote>': 'lote', '<principal>': 'principal', '{{config:ramos.principal}}': 'principal' };
function invocacoesDoMerge(texto) {
  return texto.split(/\r?\n/).flatMap((linha) => {
    const direcoes = [...linha.matchAll(/\b(ticket|lote|principal) → (ticket|lote|principal)\b/g)].map((m) => [m[1], m[2]]);
    const pares = direcoes.length ? direcoes : TIPOS.flatMap((o) => TIPOS.map((d) => [o, d]));
    return [...linha.matchAll(/node forge\/motor\/merge-verificado\.mjs([^`\n]*)/g)].map((m) => m[1].trim().split(/\s+/).filter(Boolean))
      .filter((args) => args.length) // a citação do script sem argumentos (a tabela das saídas) não é uma combinação
      .flatMap((args) => pares.map(([o, d]) => ({ linha: linha.trim(), args: args.map((a) => (a === '<origem>' ? RAMO[o] : a === '<destino>' ? RAMO[d] : FIXOS[a] ? RAMO[FIXOS[a]] : a)) })));
  });
}
const recusaDoMerge = (args) => {
  try { return recusaDaCombinacao(lerArgs(args), R_MV); } catch (e) { if (e instanceof UsoMv) return e.message; throw e; }
};

test('5: cada merge verificado citado nos modelos, em cada direção que a linha lhe dá, é aceite pelo parser e pelas recusas do script', () => {
  const problemas = [];
  let n = 0;
  for (const f of MDS) {
    for (const { linha, args } of invocacoesDoMerge(ler(f))) {
      n++;
      const r = recusaDoMerge(args);
      if (r) problemas.push(`${f}: «${args.join(' ')}» (de «${linha.slice(0, 90)}») → ${r}`);
    }
  }
  const proc = ler('docs/agents/processo-orquestrador.md');
  const seccao = proc.slice(proc.indexOf('### Merge verificado'), proc.indexOf('\n### ', proc.indexOf('### Merge verificado') + 1));
  const soltas = [...new Set([...seccao.matchAll(/`(--[a-z][a-z-]*)`/g)].map((m) => m[1]))];
  for (const o of soltas) {
    const r = recusaDoMerge([RAMO.ticket, RAMO.lote, '--aplicar', o]);
    if (r) problemas.push(`processo-orquestrador.md, «Merge verificado»: ${o} no merge de um ticket no lote → ${r}`);
  }
  assert.deepEqual([...new Set(problemas)], []);
  assert.ok(n >= 2 && soltas.includes('--lote-pronto'), `não vácuo: ${n} invocações, opções soltas ${soltas.join(' ')}`);
});

test('5: o oráculo morde: --aplicar no principal, --lote-pronto sem --aplicar e uma opção inventada são recusados', () => {
  assert.equal(R_MV.eLote(RAMO.lote) && R_MV.ePrincipal(RAMO.principal), true);
  assert.match(recusaDoMerge([RAMO.lote, RAMO.principal, '--aplicar']), /nunca avança a principal/);
  assert.match(recusaDoMerge([RAMO.ticket, RAMO.lote, '--lote-pronto']), /--lote-pronto só com --aplicar/);
  assert.match(recusaDoMerge([RAMO.ticket, RAMO.lote, '--inventada']), /argumento desconhecido/);
  assert.equal(recusaDoMerge([RAMO.lote, RAMO.principal]), null);
  assert.equal(invocacoesDoMerge('`node forge/motor/merge-verificado.mjs <origem> <destino> --aplicar`').length, 9, 'sem direção: as 9');
  assert.deepEqual(invocacoesDoMerge('| lote → principal | `node forge/motor/merge-verificado.mjs <origem> <destino>` |').map((x) => x.args), [[RAMO.lote, RAMO.principal]]);
});

// 6. A constituição punha o speckit-converge depois da suíte completa; o AGENTS.md e o processo do orquestrador põem-no com as revisões, antes
// do implementador dos achados. Oráculo: a ordem dos passos do fecho no passo 5 do AGENTS.md (a fonte) e, em cada outro trecho que descreve
// o fecho, os mesmos passos (todos presentes) pela mesma ordem.
const PASSOS_DO_FECHO = ['code-review', 'speckit-converge', 'implementador novo', 'suíte completa'];
function trecho(texto, inicio, fim) {
  const i = texto.indexOf(inicio);
  assert.ok(i >= 0, `trecho «${inicio}» em falta`);
  const j = texto.indexOf(fim, i + inicio.length);
  return texto.slice(i, j < 0 ? undefined : j);
}
const ordemNoTrecho = (t) => PASSOS_DO_FECHO.map((p) => t.toLowerCase().indexOf(p));
function problemasDaOrdem(trechos) {
  const p = [];
  for (const [onde, t] of trechos) {
    const pos = ordemNoTrecho(t);
    PASSOS_DO_FECHO.forEach((x, k) => { if (pos[k] < 0) p.push(`${onde}: falta «${x}»`); });
    if (pos.every((x) => x >= 0) && pos.some((x, k) => k && x < pos[k - 1])) p.push(`${onde}: ${PASSOS_DO_FECHO.slice().sort((a, b) => pos[PASSOS_DO_FECHO.indexOf(a)] - pos[PASSOS_DO_FECHO.indexOf(b)]).join(' → ')}`);
  }
  return p;
}

test('6: os passos do fecho do lote têm a ordem do AGENTS.md em todos os modelos que os descrevem', () => {
  const ag = ler('AGENTS.md'), proc = ler('docs/agents/processo-orquestrador.md'), cons = ler('constituicao.md');
  const trechos = [
    ['AGENTS.md, passo 5', trecho(ag, '5. Fecho do lote:', '\n')],
    ['processo-orquestrador.md, «5. Fecho do lote»', trecho(proc, '## 5. Fecho do lote', '\n## 6.')],
    ['constituicao.md, princípio VI', trecho(cons, '### VI.', '\n## ')],
    ['constituicao.md, «Fluxo de trabalho»', trecho(trecho(cons, '## Fluxo de trabalho', '\n## '), 'fecho do lote:', 'merge no principal')],
  ];
  assert.deepEqual(problemasDaOrdem(trechos), []);
});

test('6: o oráculo da ordem morde: um passo fora de ordem ou em falta aparece', () => {
  assert.deepEqual(problemasDaOrdem([['x', 'code-review, implementador novo, suíte completa, speckit-converge']]), ['x: code-review → implementador novo → suíte completa → speckit-converge']);
  assert.deepEqual(problemasDaOrdem([['x', 'code-review, speckit-converge, suíte completa']]), ['x: falta «implementador novo»']);
});

test('docs/agents/ tem o tracker, os rótulos, o domínio e as decisões, com as linhas que as skills leem', () => {
  for (const f of ['issue-tracker.md', 'triage-labels.md', 'domain.md', 'decisoes.md']) assert.ok(MDS.includes(`docs/agents/${f}`), `falta docs/agents/${f}`);
  assert.ok(ler('docs/agents/issue-tracker.md').includes('**PRs as a request surface: no.**'), 'a linha que o /triage lê');
  const rotulos = ler('docs/agents/triage-labels.md');
  assert.ok(rotulos.includes('| Label in mattpocock/skills | Label in our tracker |'));
  for (const r of ['needs-triage', 'needs-info', 'ready-for-agent', 'ready-for-human', 'wontfix']) assert.ok(rotulos.includes(`| \`${r}\``), `falta o rótulo ${r}`);
  for (const s of ['GLOSSARY.md', 'GLOSSARY-MAP.md', 'docs/adr/']) assert.ok(ler('docs/agents/domain.md').includes(s));
});

// Caso de origem: medições de 13 e 14/12/2026 em dois bancos de tarefas com casos ocultos (9 tarefas em que um módulo consumidor, não
// citado no ticket, depende do que o módulo alterado devolve). Com o Haiku 5.5: só o ticket, 3 de 48 sessões; a frase escrita no
// ficheiro do agente (lido como ficheiro ou dado como prompt de sistema), 6 e 4 de 48; a frase no pedido de lançamento, 45 e 41 de 48.
// Por isso a frase vive no pedido que o orquestrador escreve, e não no ficheiro do agente.
test('o pedido de lançamento do implementador leva a frase dos consumidores', () => {
  const frase = 'Lê o contrato e os consumidores afetados (os módulos que usam o que vais mudar) antes de alterar código. Preserva os comportamentos existentes.';
  assert.ok(ler('docs/agents/processo-orquestrador.md').includes(frase), 'a frase dos consumidores saiu do processo do orquestrador');
  assert.ok(!ler('.claude/agents/desenvolvedor.md').includes(frase), 'a frase voltou ao ficheiro do agente, onde não teve efeito medido');
});
