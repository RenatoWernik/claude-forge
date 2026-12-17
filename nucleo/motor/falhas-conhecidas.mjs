#!/usr/bin/env node
// A lista versionada de falhas conhecidas (P06; porta do falhas-conhecidas.mjs do projeto anterior em versão anterior, #448 e #457): só encolhe.
// - onde: manifesto.falhas do forge.config.json (por omissão forge/falhas-conhecidas.json);
// - forma: cada entrada traz teste, motivo, issue (#N), dono e data (AAAA-MM-DD);
// - encolher: uma entrada NOVA (um `teste` que o ramo de base não tinha) só entra com uma issue NOVA, isto é, que nenhuma entrada da base já usa.
//   Acrescentar um vermelho a uma issue velha (`+1 na #441`) é o modo de a lista crescer sem ninguém o decidir: pede-se uma issue para ele.
// «Pré-existente» nunca é juízo de um agente: ou está nesta lista, ou o merge verificado reproduz a falha no destino.
//   node forge/motor/falhas-conhecidas.mjs [--base <ref>] [--raiz <repo>]   (0 ok; 1 a lista cresceu ou está mal formada; 2 uso; base: origin/<ramo principal>)
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ErroConfig, lerConfig } from '../config.mjs';
import { ehPrincipal } from '../principal.mjs';

const CAMPOS = ['teste', 'motivo', 'issue', 'dono', 'data'];

// o caminho da lista, relativo à raiz, pelo forge.config.json
export const caminhoDe = (raiz) => lerConfig(raiz).manifesto.falhas;

// os problemas de forma de uma lista já lida (JSON); vazio = bem formada. `exigeDono: false` lê uma lista anterior ao `dono` (projeto anterior #457): o merge
// verificado lê a lista do DESTINO, que num lote velho ainda não a tem, e recusá-la impediria o lote de receber a main que a corrige.
export function problemasDeForma(j, { exigeDono = true } = {}) {
  if (j?.versao !== 1 || !Array.isArray(j.falhas)) return ['falhas-conhecidas.json: versao 1 com falhas[] esperada'];
  const p = [], vistos = new Set();
  for (const f of j.falhas) {
    const em = JSON.stringify(f);
    const campos = exigeDono ? CAMPOS : CAMPOS.filter((k) => k !== 'dono');
    if (!campos.every((k) => typeof f?.[k] === 'string' && f[k])) { p.push(`cada entrada tem ${campos.join(', ')} (${em})`); continue; }
    if (!/^#\d+$/.test(f.issue)) p.push(`a issue é #N (${em})`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.data)) p.push(`a data é AAAA-MM-DD (${em})`);
    if (vistos.has(f.teste)) p.push(`teste repetido: ${f.teste}`);
    vistos.add(f.teste);
  }
  return p;
}

// o que a lista `atual` acrescentou à `base` sem uma issue nova; vazio = só encolheu ou ficou igual
export function problemasDeCrescimento(base, atual) {
  const doBase = new Set((base?.falhas ?? []).map((f) => f.teste)), issuesDoBase = new Set((base?.falhas ?? []).map((f) => f.issue));
  return (atual?.falhas ?? []).filter((f) => !doBase.has(f.teste) && issuesDoBase.has(f.issue))
    .map((f) => `entrada nova sem issue nova: «${f.teste}» aponta para ${f.issue}, que já tem entradas na lista; abra uma issue para este vermelho`);
}

function lerArgs(argv) {
  const o = { base: null, raiz: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--base' || argv[i] === '--raiz') { if (!argv[i + 1] || argv[i + 1].startsWith('--')) throw new Error(`${argv[i]} precisa de um valor`); o[argv[i].slice(2)] = argv[++i]; }
    else throw new Error(`argumento desconhecido: ${argv[i]}`);
  }
  return o;
}

export function main(argv, saida = console.log) {
  let o;
  try { o = lerArgs(argv); } catch (e) { saida(`falhas-conhecidas: ${e.message}`); return 2; }
  const raiz = resolve(o.raiz ?? spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8', windowsHide: true }).stdout.trim());
  let caminho, base;
  try {
    const config = lerConfig(raiz);
    caminho = config.manifesto.falhas;
    base = o.base ?? `origin/${config.ramos.principal}`;
  } catch (e) {
    if (!(e instanceof ErroConfig)) throw e;
    saida(`falhas-conhecidas: ${e.message.split('\n')[0]}`);
    return 2;
  }
  let atual;
  try { atual = JSON.parse(readFileSync(join(raiz, caminho), 'utf8')); } catch (e) { saida(`falhas-conhecidas: não li ${caminho}: ${e.message}`); return 1; }
  const b = spawnSync('git', ['show', `${base}:${caminho}`], { cwd: raiz, encoding: 'utf8', windowsHide: true });
  let lista = null;
  if (b.status === 0) { try { lista = JSON.parse(b.stdout); } catch { saida(`falhas-conhecidas: ${caminho} em ${base} não é JSON`); return 2; } }
  else if (spawnSync('git', ['rev-parse', '--verify', '-q', `${base}^{commit}`], { cwd: raiz, windowsHide: true }).status !== 0) { saida(`falhas-conhecidas: a base ${base} não existe`); return 2; }
  const p = [...problemasDeForma(atual), ...problemasDeCrescimento(lista, atual)];
  for (const m of p) saida(`FAIL ${m}`);
  if (!p.length) saida(`ok falhas-conhecidas: ${atual.falhas.length} entrada(s), nenhuma a mais do que em ${base}`);
  return p.length ? 1 : 0;
}

if (ehPrincipal(import.meta.url)) process.exitCode = main(process.argv.slice(2));
