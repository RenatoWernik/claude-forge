// P26c: o README.md da raiz e o CHANGELOG.md. Reprova: um comando do README que não existe.
// Oráculos fechados (só os segmentos de código do README: blocos ``` linha a linha e `código` em linha):
//   - `node <caminho>.mjs` e todo o `.mjs` citado: o ficheiro existe no repositório (`forge/<x>` = o instalado → `nucleo/<x>`);
//     um caminho com marcador (`<pasta>`, `${…}`) não se confere;
//   - `forge <comando>` e `forge.mjs <comando>`: o comando está nos que o bin/forge.mjs despacha (COMANDOS, o mesmo oráculo dos modelos);
//     cada `--opção` desse segmento está no texto de uso do bin/forge.mjs;
//   - `/forge:<skill>`: existe skills/<skill>/SKILL.md;
//   - `FORGE_<NOME>`: a variável aparece no código do Forge (bin/, nucleo/, perfis/, evals/, .github/, modelos/);
//   - cada ligação relativa [x](caminho) aponta para um ficheiro ou pasta do repositório;
//   - cada perfil de stack de perfis/stack/ aparece no README como `<nome>` (a lista dos perfis está completa);
//   - a versão: .claude-plugin/plugin.json = VERSAO_FORGE do bin/forge.mjs = a 1.ª versão do CHANGELOG.md.
// Os casos negativos provam que o oráculo morde (um comando inventado reprova).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { RAIZ, COMANDOS } from '../../nucleo/testes/apoio/oraculos-de-texto.mjs';

const ler = (f) => readFileSync(join(RAIZ, f), 'utf8');
const FONTE_CLI = ler('bin/forge.mjs');
// as opções do texto de uso do CLI (init, doctor, sync-hooks, memoria e aterrar estão todos nele)
const USO = FONTE_CLI.match(/export const USO = ([\s\S]*?);\r?\n/)[1];
const OPCOES = new Set(USO.match(/--[a-z][\w-]*/g));

// o código do Forge onde as variáveis FORGE_* têm de existir
const PASTAS_DE_CODIGO = ['bin', 'nucleo', 'perfis', 'evals', '.github', 'modelos'];
let codigo;
function codigoDoForge() {
  if (codigo) return codigo;
  const partes = [];
  const andar = (d) => {
    for (const n of readdirSync(d)) {
      if (n === 'node_modules' || n === 'saidas') continue;
      const p = join(d, n);
      if (statSync(p).isDirectory()) andar(p);
      else if (/\.(?:mjs|cjs|js|json|ya?ml|sh)$/.test(n)) partes.push(readFileSync(p, 'utf8'));
    }
  };
  for (const d of PASTAS_DE_CODIGO) andar(join(RAIZ, d));
  return (codigo = partes.join('\n'));
}

export function segmentosDeCodigo(texto) {
  const seg = [];
  const semBlocos = texto.replace(/```[^\n]*\n([\s\S]*?)```/g, (_, corpo) => {
    seg.push(...corpo.split(/\r?\n/).filter((l) => l.trim()));
    return '';
  });
  for (const m of semBlocos.matchAll(/`([^`\n]+)`/g)) seg.push(m[1]);
  return seg;
}

const comMarcador = (c) => /[<>{}$*]/.test(c);
const existeNoForge = (c) => (c.startsWith('forge/') ? existsSync(join(RAIZ, 'nucleo', c.slice('forge/'.length))) : existsSync(join(RAIZ, c)));

export function problemasDoReadme(texto, { codigoForge = codigoDoForge } = {}) {
  const p = [];
  for (const s of segmentosDeCodigo(texto)) {
    for (const m of s.matchAll(/(?<![\w/.}-])([\w./-]*[\w-]\.(?:mjs|cjs))\b/g)) {
      const c = m[1].replace(/^\.\//, '');
      if (!comMarcador(c) && !existeNoForge(c)) p.push(`${c}: o script não existe`);
    }
    // `forge <comando>` (o atalho) e `…/forge.mjs <comando>` (o CLI pelo caminho)
    const cli = [...s.matchAll(/(?<![\w/.:-])forge ([a-z][\w-]*)|forge\.mjs ([a-z][\w-]*)/g)].map((m) => m[1] ?? m[2]);
    for (const c of cli) if (!COMANDOS.includes(c)) p.push(`forge ${c}: comando que o bin/forge.mjs não tem`);
    if (cli.length) for (const o of s.match(/--[a-z][\w-]*/g) ?? []) if (!OPCOES.has(o)) p.push(`${o}: opção que o uso do bin/forge.mjs não tem (${s})`);
    for (const m of s.matchAll(/\/forge:([\w-]+)/g)) if (!existsSync(join(RAIZ, 'skills', m[1], 'SKILL.md'))) p.push(`/forge:${m[1]}: skill que não existe`);
    for (const m of s.matchAll(/\bFORGE_[A-Z][A-Z0-9_]*[A-Z0-9]\b/g)) if (!codigoForge().includes(m[0])) p.push(`${m[0]}: variável que o código do Forge não usa`);
  }
  for (const m of texto.matchAll(/\]\(([^)\s#]+)(?:#[^)]*)?\)/g)) {
    const alvo = m[1];
    if (/^[a-z]+:/i.test(alvo)) continue;
    if (!existsSync(join(RAIZ, alvo))) p.push(`[${alvo}]: ligação para um ficheiro que não existe`);
  }
  return [...new Set(p)];
}

const README = ler('README.md');

test('o oráculo morde: comandos, opções, scripts, skills, variáveis e ligações inventados reprovam', () => {
  const casos = [
    ['`forge inexistente`', /forge inexistente/],
    ['```\nnode bin/forge.mjs actualizar x\n```', /forge actualizar/],
    ['`forge init <pasta> --nao-existe`', /--nao-existe/],
    ['`node scripts/nao-existe.mjs`', /scripts\/nao-existe\.mjs/],
    ['`forge/motor/nao-existe.mjs`', /forge\/motor\/nao-existe\.mjs/],
    ['`/forge:forge-update`', /forge:forge-update/],
    ['`FORGE_NAO_EXISTE=1`', /FORGE_NAO_EXISTE/],
    ['[x](docs/nao-existe.md)', /docs\/nao-existe\.md/],
  ];
  for (const [texto, esperado] of casos) {
    const p = problemasDoReadme(texto, { codigoForge: () => '' });
    assert.ok(p.some((x) => esperado.test(x)), `${texto} → ${JSON.stringify(p)}`);
  }
  // e o que existe passa
  assert.deepEqual(problemasDoReadme('`forge init <pasta> --sim`, `node scripts/verificar-agnostico.mjs`, `forge/motor/executor.mjs`, `/forge:forge-init`, [p](CHANGELOG.md)'), []);
});

test('cada comando, script, skill, variável e ligação do README existe', () => {
  assert.deepEqual(problemasDoReadme(README), []);
});

test('o README cobre os dois modos de entrada e nomeia todos os perfis de stack', () => {
  for (const c of ['init', 'aterrar', 'doctor']) assert.match(README, new RegExp(`\`forge ${c}\\b`), c);
  const perfis = readdirSync(join(RAIZ, 'perfis', 'stack')).filter((n) => statSync(join(RAIZ, 'perfis', 'stack', n)).isDirectory());
  assert.ok(perfis.length >= 12, perfis.join(','));
  const emFalta = perfis.filter((n) => !README.includes(`\`${n}\``));
  assert.deepEqual(emFalta, []);
});

// A contagem de testes do README é um piso redondo («1,400+ in CI»), nunca um número exato que fica velho a cada teste novo. O repositório
// não guarda o resumo da última CI (fica no log do run); por isso o oráculo é a forma: cada «N in CI» tem «+» e N é múltiplo de 100.
export function contagensExatas(texto) {
  return [...texto.matchAll(/(\d{1,3}(?:,\d{3})+|\d+)(\+?) in CI\b/g)].filter((m) => !m[2] || Number(m[1].replace(/,/g, '')) % 100 !== 0).map((m) => m[0]);
}

test('a contagem de testes do README é um piso («N+», múltiplo de 100), para não ficar desatualizada', () => {
  assert.deepEqual(contagensExatas('| tests | 1436 in CI, 0 failed |'), ['1436 in CI']);
  assert.deepEqual(contagensExatas('| tests | 1,436+ in CI |'), ['1,436+ in CI']);
  assert.deepEqual(contagensExatas('| tests | 1,400+ in CI, 0 failed |'), []);
  assert.ok(/\d[\d,]*\+ in CI\b/.test(README), 'o README diz quantos testes há na CI, como um piso');
  assert.deepEqual(contagensExatas(README), []);
});

test('a versão é a mesma no plugin, no CLI e no topo do CHANGELOG', () => {
  const plugin = JSON.parse(ler('.claude-plugin/plugin.json')).version;
  const cli = FONTE_CLI.match(/export const VERSAO_FORGE = '([^']+)'/)[1];
  const changelog = ler('CHANGELOG.md').match(/^## \[?v?(\d+\.\d+\.\d+[\w.-]*)\]?/m)?.[1];
  assert.deepEqual([plugin, cli], [changelog, changelog]);
});
