// O oráculo dos diagramas do Forge (os blocos Mermaid dos .md e o desenho SVG do README): o que cada diagrama cita existe, e as cores
// leem-se nos dois temas do GitHub. Usado por scripts/testes/readme-diagramas.test.mjs e scripts/testes/diagrama-svg.test.mjs.
//   - caminho = um token com «/» (ex.: nucleo/motor/executor.mjs, perfis/stack/) ou um nome com extensão conhecida (ex.: forge.config.json):
//     existe na árvore (forge/<x> = o instalado → nucleo/<x>), ou está na lista fechada GERADOS (o que só existe num projeto instalado),
//     cujo escritor existe e contém a marca;
//   - `forge <comando>` e `forge.mjs <comando>`: o comando está nos que o bin/forge.mjs despacha (COMANDOS, o mesmo oráculo do readme.test);
//   - `--opção`: aparece no código de um script citado na mesma linha ou nos nós que a linha liga; com um `forge <comando>` nesse
//     contexto, também vale o texto de uso do bin/forge.mjs;
//   - forma para o GitHub: só flowchart (os rótulos de um sequenceDiagram não levam aspas), rótulos de nós e de arestas entre aspas,
//     sem `-- texto -->`, quebras só com <br/>, nenhum rótulo a começar como lista de markdown («1. », «- »), sem click;
//   - cores: um nó ou subgraph com fundo (classDef, style) traz a cor do texto, com contraste ≥ 4,5:1; uma linha (linkStyle, lineColor)
//     tem contraste ≥ 3:1 com os dois fundos de página do GitHub (#ffffff e #0d1117); no %%{init}%%, os pares texto/fundo do tema também.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { RAIZ, COMANDOS } from '../nucleo/testes/apoio/oraculos-de-texto.mjs';

const ler = (f) => readFileSync(join(RAIZ, f), 'utf8');
// o texto de uso do CLI (o mesmo que o readme.test lê; desde o fix do uso vs parser é o `export const USO`)
const USO = ler('bin/forge.mjs').match(/(?:export const USO|const uso) = ([\s\S]*?);\r?\n/)[1];
export const OPCOES = new Set(USO.match(/--[a-z][\w-]*/g));
export const FUNDOS_GITHUB = ['#ffffff', '#0d1117'];

// O que só existe num projeto instalado (ou no estado local .forge/ dele): o caminho como o diagrama o escreve, o ficheiro do Forge
// que o escreve ou o define, e um texto desse ficheiro que o prova.
export const GERADOS = [
  { caminho: 'forge.config.json', escritor: 'bin/forge.mjs', marca: 'forge.config.json' },
  { caminho: 'forge/VERSAO', escritor: 'bin/forge.mjs', marca: "'VERSAO'" },
  { caminho: 'forge/MANIFESTO.json', escritor: 'bin/forge.mjs', marca: "'MANIFESTO.json'" },
  { caminho: 'forge/suites.json', escritor: 'nucleo/esquemas/forge.config.schema.json', marca: 'suites.json' },
  { caminho: 'forge/mapa-suites.json', escritor: 'nucleo/esquemas/forge.config.schema.json', marca: 'mapa-suites.json' },
  { caminho: 'forge/falhas-conhecidas.json', escritor: 'nucleo/esquemas/forge.config.schema.json', marca: 'falhas-conhecidas.json' },
  { caminho: 'docs/agents/mapa-de-verificacao.md', escritor: 'bin/aterrar.mjs', marca: 'mapa-de-verificacao.md' },
  { caminho: '.claude/settings.json', escritor: 'nucleo/hooks-claude.mjs', marca: 'settings.json' },
  { caminho: '.claude/settings.local.json', escritor: 'nucleo/memoria/memoria.mjs', marca: 'settings.local.json' },
  { caminho: '.mcp.json', escritor: 'nucleo/memoria/memoria.mjs', marca: '.mcp.json' },
  { caminho: '.forge/hooks/portao/', escritor: 'nucleo/hooks-claude.mjs', marca: "'.forge', 'hooks', 'portao'" },
  { caminho: '.githooks/pre-commit', escritor: 'bin/forge.mjs', marca: 'pre-commit' },
  { caminho: '.forge/lotes-prontos.json', escritor: 'nucleo/motor/lotes-prontos.mjs', marca: 'lotes-prontos.json' },
  { caminho: '.forge/fechos/', escritor: 'nucleo/esquemas/forge.config.schema.json', marca: '.forge/fechos' },
  { caminho: '.forge/merge-verificado/', escritor: 'nucleo/motor/merge-verificado.mjs', marca: "'merge-verificado'" },
  { caminho: '.forge/resultados/', escritor: 'nucleo/motor/executor.mjs', marca: "'resultados'" },
  { caminho: '.forge/vagas/', escritor: 'nucleo/motor/executor.mjs', marca: "'vagas'" },
  { caminho: '.forge/vigia/estado.json', escritor: 'nucleo/continuidade/vigia-parados.mjs', marca: "'estado.json'" },
  { caminho: '.forge/entregas/', escritor: 'nucleo/entrega/entrega.mjs', marca: '.forge/entregas' },
  { caminho: '.checkpoints/orquestrador.md', escritor: 'nucleo/esquemas/forge.config.schema.json', marca: '"orquestrador"' },
  { caminho: '.github/workflows/entrega.yml', escritor: 'perfis/stack/web-python-ts/perfil.json', marca: '.github/workflows/entrega.yml' },
];
const GERADO = new Set(GERADOS.map((g) => g.caminho));

// ---- cores: contraste WCAG 2 entre duas cores #rgb ou #rrggbb ----
export function luminancia(hex) {
  let h = String(hex).trim().replace(/^#/, '');
  if (h.length === 3) h = [...h].map((c) => c + c).join('');
  if (!/^[0-9a-f]{6}$/i.test(h)) throw new Error(`cor inválida: ${hex}`);
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contraste(a, b) {
  const [x, y] = [luminancia(a), luminancia(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}
const props = (texto) => Object.fromEntries([...texto.matchAll(/([a-z-]+)\s*:\s*([^,;]+)/gi)].map((m) => [m[1].toLowerCase(), m[2].trim()]));
const eHex = (v) => /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(String(v ?? ''));

// os problemas de cor de uma linha de estilo (classDef, style, linkStyle)
function problemasDeCor(l) {
  const p = [];
  const m = l.match(/^\s*(classDef|style|linkStyle)\s+\S+\s+(.*)$/);
  if (!m) return p;
  const v = props(m[2]);
  if (m[1] === 'linkStyle' || v.fill === undefined || v.fill === 'none') {
    if (v.stroke !== undefined) {
      if (!eHex(v.stroke)) p.push(`cor que não é #hex: ${l.trim()}`);
      else for (const f of FUNDOS_GITHUB) if (contraste(v.stroke, f) < 3) p.push(`linha ${v.stroke} com contraste ${contraste(v.stroke, f).toFixed(2)} < 3 sobre ${f}: ${l.trim()}`);
    }
    return p;
  }
  if (!eHex(v.fill) || (v.color !== undefined && !eHex(v.color)) || (v.stroke !== undefined && !eHex(v.stroke))) { p.push(`cor que não é #hex: ${l.trim()}`); return p; }
  if (v.color === undefined) { p.push(`fundo sem a cor do texto (color:), que o tema escuro trocaria: ${l.trim()}`); return p; }
  const c = contraste(v.fill, v.color);
  if (c < 4.5) p.push(`texto ${v.color} sobre ${v.fill} com contraste ${c.toFixed(2)} < 4,5: ${l.trim()}`);
  return p;
}

// os problemas do %%{init: …}%%: JSON válido e os pares do tema legíveis
function problemasDoInit(l) {
  const m = l.match(/^\s*%%\{\s*init\s*:\s*([\s\S]*)\}%%\s*$/);
  if (!m) return [];
  let cfg;
  try { cfg = JSON.parse(m[1]); } catch (e) { return [`%%{init}%% sem JSON válido: ${e.message}`]; }
  const t = cfg.themeVariables ?? {};
  const p = [];
  for (const [a, b] of [['primaryTextColor', 'primaryColor'], ['textColor', 'edgeLabelBackground'], ['titleColor', 'clusterBkg']]) {
    if (t[a] === undefined && t[b] === undefined) continue;
    if (!eHex(t[a]) || !eHex(t[b])) { p.push(`%%{init}%%: ${a} e ${b} têm de vir os dois em #hex`); continue; }
    const c = contraste(t[a], t[b]);
    if (c < 4.5) p.push(`%%{init}%%: ${a} ${t[a]} sobre ${b} ${t[b]} com contraste ${c.toFixed(2)} < 4,5`);
  }
  if (t.lineColor !== undefined) for (const f of FUNDOS_GITHUB) if (!eHex(t.lineColor) || contraste(t.lineColor, f) < 3) p.push(`%%{init}%%: lineColor ${t.lineColor} ilegível sobre ${f}`);
  return p;
}

export function blocosMermaid(texto) {
  return [...String(texto).replace(/\r\n/g, '\n').matchAll(/```mermaid\n([\s\S]*?)```/g)].map((m) => m[1]);
}

const semAspas = (l) => l.replace(/"[^"\n]*"/g, '""');
export const instalado = (c) => (c === 'forge/' || c.startsWith('forge/') ? `nucleo/${c.slice('forge/'.length)}` : c);
const fontes = new Map();
const fonte = (c) => {
  const f = join(RAIZ, instalado(c));
  if (!fontes.has(f)) fontes.set(f, existsSync(f) && statSync(f).isFile() ? readFileSync(f, 'utf8') : '');
  return fontes.get(f);
};

// os caminhos de um texto: primeiro os que têm «/», depois os nomes soltos com extensão
const RE_BARRA = /(?<![\w./@:-])((?:\.?[\w-]+(?:\.[\w-]+)*\/)+(?:\.?[\w-]+(?:\.[\w-]+)*)?)/g;
export function caminhosDe(texto) {
  const t = texto.replace(/<br\/>/g, ' ');
  const comBarra = [...t.matchAll(RE_BARRA)].map((m) => m[1]);
  const resto = t.replace(RE_BARRA, ' ');
  const soltos = [...resto.matchAll(/(?<![\w./-])(\.?[\w-]+(?:\.[\w-]+)*\.(?:mjs|cjs|js|json|ya?ml|md|sh|toml))(?![\w.])/g)].map((m) => m[1]);
  return [...comBarra, ...soltos];
}

// um caminho existe no Forge (o instalado forge/ = nucleo/) ou é um dos GERADOS
export const caminhoValido = (c) => GERADO.has(c) || existsSync(join(RAIZ, instalado(c)));

// os problemas de um texto qualquer (o de um nó do SVG, por exemplo): caminhos, comandos do CLI e opções
export function problemasDoTexto(texto, { scripts = [] } = {}) {
  const p = [];
  for (const c of caminhosDe(texto)) if (!caminhoValido(c)) p.push(`${c}: caminho que não existe no Forge nem está em GERADOS`);
  const cli = [...texto.matchAll(/(?<![\w/.:-])forge ([a-z][\w-]*)|forge\.mjs ([a-z][\w-]*)/g)].map((m) => m[1] ?? m[2]);
  for (const c of cli) if (!COMANDOS.includes(c)) p.push(`forge ${c}: comando que o bin/forge.mjs não tem`);
  const fontesDeOpcoes = [...scripts, ...caminhosDe(texto)].filter((c) => /\.(?:mjs|cjs)$/.test(c));
  for (const o of texto.match(/(?<![\w-])--[a-z][\w-]*/g) ?? []) {
    const re = new RegExp(`${o.replace(/[-]/g, '\\-')}(?![\\w-])`);
    if (!(fontesDeOpcoes.some((s) => re.test(fonte(s))) || (cli.length && OPCOES.has(o)))) p.push(`${o}: opção que nenhum script do texto tem (${texto.trim()})`);
  }
  return p;
}

export function problemasDosDiagramas(texto) {
  const p = [];
  const vistos = [];
  for (const bloco of blocosMermaid(texto)) {
    const linhas = bloco.split('\n');
    const primeira = linhas.findIndex((l) => l.trim() && !/^\s*%%/.test(l));
    if (!/^\s*(?:flowchart|graph)\s+(?:TD|TB|LR|RL|BT)\b/.test(linhas[primeira] ?? '')) p.push(`bloco sem flowchart na 1.ª linha: ${linhas[primeira]}`);
    for (const l of linhas.slice(0, primeira)) p.push(...problemasDoInit(l));
    // os rótulos dos nós (e dos subgraphs), para o contexto de cada linha
    const rotulos = new Map();
    for (const l of linhas) for (const m of l.matchAll(/(?:^|[\s;&|>])([A-Za-z]\w*)\s*(?:\[\[|\[\(|\(\[|\(\(|\{\{|\[|\(|\{)\s*"([^"\n]*)"/g)) rotulos.set(m[1], m[2]);
    for (const l of linhas.slice(primeira + 1)) {
      if (!l.trim() || /^\s*%%/.test(l)) continue;
      const fora = semAspas(l);
      // forma para o GitHub
      if (/^\s*click\b/.test(fora)) p.push(`click não é permitido: ${l.trim()}`);
      if (/^\s*(?:classDef|style|linkStyle)\b/.test(fora)) { p.push(...problemasDeCor(l)); continue; }
      if (/^\s*class\s/.test(fora)) continue;
      if (/(?:fill|color|stroke)\s*:/.test(fora)) p.push(`cor fora de classDef, style ou linkStyle: ${l.trim()}`);
      if (/\w\s*(?:\[\[|\[\(|\(\[|\(\(|\{\{|\[|\(|\{)\s*(?!["[({])/.test(fora)) p.push(`rótulo de nó sem aspas: ${l.trim()}`);
      if (/\|(?!"")[^|]*\|/.test(fora)) p.push(`rótulo de aresta sem aspas: ${l.trim()}`);
      if (/(?<![-.=])--\s/.test(fora)) p.push(`aresta com texto no meio (use -->|"rótulo"|): ${l.trim()}`);
      if (/<br\s*>|\\n/i.test(l)) p.push(`quebra de linha que não é <br/>: ${l.trim()}`);
      // um rótulo que começa por «1. », «1) », «- » ou «* » é lido como lista de markdown e sai «Unsupported markdown: list» (visto no mermaid 11)
      if (/"\s*(?:\d+[.)]|[-*+])\s/.test(l)) p.push(`rótulo que começa como uma lista de markdown: ${l.trim()}`);
      // o contexto: a linha e os rótulos dos nós que ela nomeia fora das aspas
      const ids = [...fora.matchAll(/[A-Za-z]\w*/g)].map((m) => m[0]).filter((id) => rotulos.has(id));
      const contexto = [l, ...ids.map((id) => rotulos.get(id))].join(' ');
      vistos.push(...caminhosDe(l));
      const scripts = caminhosDe(contexto);
      const comCli = /(?<![\w/.:-])forge [a-z]|forge\.mjs [a-z]/.test(contexto);
      for (const x of problemasDoTexto(l, { scripts })) {
        // uma opção sem script na própria linha vale se o contexto tiver um comando do forge que a aceite
        const o = x.match(/^(--[a-z][\w-]*): opção/)?.[1];
        if (!(o && comCli && OPCOES.has(o))) p.push(x);
      }
    }
  }
  return { problemas: [...new Set(p)], caminhos: vistos };
}

// as partes do Forge que o diagrama do README tem de mostrar, cada uma por ficheiros ou comandos dela (o Mermaid e o desenho SVG)
export const PARTES = {
  'instalação': ['forge init', 'nucleo/detetor.mjs'],
  'processo e agentes': ['modelos/.claude/agents/desenvolvedor.md', 'modelos/.claude/agents/merge.md'],
  'portão': ['nucleo/portao/portao-forge.mjs'],
  'motor': ['nucleo/motor/merge-verificado.mjs', 'NOVA FALHA'],
  'CI e entrega': ['nucleo/motor/mv-ci.mjs', 'nucleo/entrega/entrega.mjs'],
  'continuidade e memória': ['nucleo/continuidade/contexto.mjs', 'nucleo/memoria/ai-memory-garantir.mjs'],
  'observatório': ['observatorio/observador.md'],
};
export const partesEmFalta = (texto) => Object.entries(PARTES).filter(([, ms]) => !ms.every((m) => texto.includes(m))).map(([p]) => p);