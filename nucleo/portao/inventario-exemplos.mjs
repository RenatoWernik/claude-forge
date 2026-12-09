#!/usr/bin/env node
// Passo 2 da Lauren Tan («limpar os exemplos antigos, porque o próximo agente copia o que vê»), medido:
// corre as regras de um portão sobre cada linha dos ficheiros versionados de texto de um repositório e lista as linhas que o portão barraria
// se fossem um comando. Só lê.
//   node inventario-exemplos.mjs <repo> [--portao <hook.mjs que exporta regraPartida>] [--json saida.json]
// P09 (porte do kit:inventario-exemplos.mjs): sem --portao, o portão do Forge (o mesmo do replay: só as regras que leem o comando); as linhas
// mostradas e gravadas passam pela redação do replay (nunca imprime um segredo). Saída: 0 corrido; 2 uso errado ou o git não leu o repositório.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { carregaRegra, redige } from './replay.mjs';
import { pastasIgnoradas } from '../detetor.mjs';

const TEXTO = /\.(md|ps1|sh|bash|cmd|bat|mjs|cjs|js|ts|py|json|ya?ml|txt)$/i;

// → { ficheiros_lidos, achados: [{ f, linha, regra, texto }] }; null se o git não listou o repositório
export function inventario({ repo, regraPartida }) {
  const r = spawnSync('git', ['-C', repo, 'ls-files', '-z'], { encoding: 'utf8', maxBuffer: 1 << 28, windowsHide: true });
  if (r.status !== 0) return null;
  const ls = r.stdout.split('\0').filter(Boolean);
  const achados = [];
  // P19c: as pastas de dependências vêm dos perfis (detecao.ignorar), não de um nome de gestor de pacotes no núcleo
  const terceiros = new Set(['vendor', 'dist', ...pastasIgnoradas(repo)]);
  const deTerceiros = (f) => f.split('/').slice(0, -1).some((s) => terceiros.has(s));
  for (const f of ls.filter((f) => TEXTO.test(f) && !deTerceiros(f) && !/portao[-\w]*\.(test\.)?mjs$/.test(f) && !/inventario/.test(f))) {
    let t; try { t = readFileSync(join(repo, f), 'utf8'); } catch { continue; }
    if (t.length > 2_000_000) continue;
    t.split(/\r?\n/).forEach((linha, i) => {
      const l = linha.replace(/^\s*(?:[-*>]|\d+\.)\s+/, '').replace(/^`+|`+$/g, '').trim();
      if (l.length < 6 || l.length > 400) return;
      let r; try { r = regraPartida(l); } catch { return; }
      if (r) achados.push({ f, linha: i + 1, regra: r.id ?? r.nome ?? String(r), texto: redige(l).slice(0, 160) });
    });
  }
  return { ficheiros_lidos: ls.length, achados };
}

const valor = (argv, nome) => { const i = argv.indexOf(nome); return i >= 0 ? argv[i + 1] : undefined; };

export async function main(argv, { escrever = (t) => process.stdout.write(t), erro = (t) => process.stderr.write(t) } = {}) {
  const repo = argv[0];
  if (!repo || repo.startsWith('--')) { erro('uso: inventario-exemplos.mjs <repo> [--portao <hook.mjs>] [--json saida.json]\n'); return 2; }
  const x = inventario({ repo, regraPartida: await carregaRegra(valor(argv, '--portao')) });
  if (!x) { erro(`inventario: o git não listou os ficheiros de ${repo}\n`); return 2; }
  const { achados } = x;
  const porRegra = {}, porTipo = {};
  for (const a of achados) { porRegra[a.regra] = (porRegra[a.regra] ?? 0) + 1; const tipo = /\.md$/i.test(a.f) ? 'texto (.md)' : 'código/script'; porTipo[tipo] = (porTipo[tipo] ?? 0) + 1; }
  escrever(JSON.stringify({ repo, ficheiros_lidos: x.ficheiros_lidos, achados: achados.length, porRegra, porTipo }, null, 1) + '\n');
  for (const a of achados.slice(0, 25)) escrever(`${a.f}:${a.linha} [${a.regra}] ${a.texto}\n`);
  if (achados.length > 25) escrever(`… e mais ${achados.length - 25} (a lista inteira com --json)\n`);
  const saida = valor(argv, '--json');
  if (saida) writeFileSync(saida, JSON.stringify(achados, null, 1));
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) process.exitCode = await main(process.argv.slice(2));
