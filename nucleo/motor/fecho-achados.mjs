#!/usr/bin/env node
// Rendimento da revisão de fecho (P15; porta do fecho-achados.mjs do projeto anterior, #461; método da Lauren Tan: cada achado que nenhuma checagem apanhou vira uma checagem).
// A tabela «achado · uma checagem existente o apanharia? · issue <rótulo>», a sua validação e a recusa do push de um lote para a principal estão no portão
// (portao/regras/achados.mjs, P08). Este script faz o resto do contrato:
//   node forge/motor/fecho-achados.mjs verificar <lote|achados.md>   # a mesma validação do portão, com o gh a sério; 0 válida, 1 com problemas
//   node forge/motor/fecho-achados.mjs contador <lote|achados.md>    # a linha «fecho <lote>: achados N, só a revisão M» para o checkpoint (regista-a o orquestrador; nunca à mão)
//   node forge/motor/fecho-achados.mjs sequencia [checkpoint.md]     # lê essas linhas do checkpoint; 3 fechos seguidos com 0 só da revisão → «propor ao responsável reduzir a revisão» (saída 1)
// «Só a revisão» = os achados cuja resposta é «não»: nenhuma checagem existente os apanhava. A pasta dos fechos e o rótulo são `achados.pasta` e `achados.rotulo`
// do forge.config.json; o checkpoint por omissão é o do orquestrador, .checkpoints/<orquestrador.nome>.md no checkout principal. Saídas: 0, 1, 2 uso ou sem ficheiro.
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { lerConfig } from '../config.mjs';
import { checkoutPrincipal } from '../portao/git.mjs';
import { achadosDoLote, issuesVirarChecagem, lerTabela, pastaDosFechos, respostaDe, validaTabela } from '../portao/regras/achados.mjs';
import { ehPrincipal } from '../principal.mjs';

export function contador(texto) {
  const t = lerTabela(texto);
  if (!t) throw new Error('achados.md sem a tabela «achado · uma checagem existente o apanharia? · issue <rótulo>»');
  const linhas = t.nenhum ? [] : t.linhas;
  return { total: linhas.length, soRevisao: linhas.filter((l) => respostaDe(l.resposta) === 'nao').length };
}
export const linhaContador = (lote, c) => `fecho ${lote}: achados ${c.total}, só a revisão ${c.soRevisao}`;

// Os fechos do checkpoint por ordem; um fecho registado duas vezes vale pela última. `propor` com 3 ou mais fechos seguidos (os últimos) a zero.
export function sequencia(texto) {
  const por = new Map();
  for (const m of String(texto).matchAll(/fecho (\S+): achados (\d+), só a revisão (\d+)/g)) { por.delete(m[1]); por.set(m[1], Number(m[3])); }
  const so = [...por.values()];
  let seguidosAZero = 0;
  for (let i = so.length - 1; i >= 0 && so[i] === 0; i--) seguidosAZero++;
  return { fechos: so.length, seguidosAZero, propor: seguidosAZero >= 3 };
}

export function principal([cmd, alvo], { raiz = process.cwd(), gh = 'gh', escrever = (t) => console.log(t), erro = (t) => console.error(t) } = {}) {
  if (!['verificar', 'contador', 'sequencia'].includes(cmd) || (cmd !== 'sequencia' && !alvo)) { erro('uso: fecho-achados.mjs verificar|contador <lote|achados.md> | sequencia [checkpoint.md]'); return 2; }
  let c; const config = () => (c ??= lerConfig(raiz)); // só quando é preciso: um achados.md ou um checkpoint dados pelo caminho dispensam o projeto
  if (cmd === 'sequencia') {
    const f = alvo ?? join(checkoutPrincipal(raiz), '.checkpoints', `${config().orquestrador.nome}.md`);
    if (!existsSync(f)) { erro(`fecho-achados: sem o checkpoint ${f}`); return 2; }
    const s = sequencia(readFileSync(f, 'utf8'));
    escrever(`fechos medidos: ${s.fechos}; seguidos com 0 só da revisão: ${s.seguidosAZero}${s.propor ? '\nPROPOR AO RESPONSÁVEL: reduzir a revisão de fecho (3 fechos seguidos sem nenhum achado que as checagens não apanhem)' : ''}`);
    return s.propor ? 1 : 0;
  }
  const pastaDe = () => pastaDosFechos(raiz, config().achados.pasta);
  const f = existsSync(alvo) ? alvo : achadosDoLote(alvo, pastaDe());
  if (!f) { erro(`fecho-achados: sem o achados.md de ${alvo} em ${pastaDe()}`); return 2; }
  const texto = readFileSync(f, 'utf8');
  if (cmd === 'contador') { escrever(linhaContador(basename(dirname(resolve(f))).replace(/^fecho-/, ''), contador(texto))); return 0; }
  const { rotulo } = config().achados;
  const p = validaTabela(texto, () => issuesVirarChecagem({ cwd: raiz, rotulo, gh }), rotulo).problemas;
  escrever(p.length ? p.join('\n') : `${f}: tabela válida`);
  return p.length ? 1 : 0;
}

if (ehPrincipal(import.meta.url)) {
  const topo = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8', windowsHide: true });
  try { process.exitCode = principal(process.argv.slice(2), { raiz: topo.status === 0 ? topo.stdout.trim() : process.cwd() }); } catch (e) { console.error(`fecho-achados: ${e.message}`); process.exitCode = 2; }
}
