#!/usr/bin/env node
// Paridade do perfil web-python-ts (critério 3 do P19; E3: as duas contagens produzem-se na CI): as contagens (passados, falhados, saltados) do
// executor do Forge e as dos mesmos testes corridos diretamente coincidem, por suíte. O lado do executor é o ficheiro de resultados dele
// (.forge/resultados/<sha>-<árvore>-p1.json, campo `suites`); o lado direto NÃO passa pelos formatos do perfil: conta o JUnit de cada ferramenta e,
// nas suítes `codigo`, o código de saída (como o executor: 0 → 1 passado, outro → 1 falhado). Só biblioteca padrão.
//   node paridade.mjs --diretos <saida.json> <suite>=junit:<ficheiro.xml> | <suite>=codigo:<rc> …   escreve { suites: { nome: { pass, fail, skip } } }
//   node paridade.mjs <executor.json> <diretos.json>                                                   compara
// Saída: 0 iguais; 1 diferem, falta uma suíte de um lado, ou nenhum teste contado (0 == 0 nunca é paridade); 2 uso ou leitura.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

// as contagens de um JUnit (pytest, Playwright, node --test): cada <testcase>; com <failure> ou <error> é falhado, com <skipped> é saltado
export function contarJunit(xml) {
  const c = { pass: 0, fail: 0, skip: 0 };
  for (const m of xml.matchAll(/<testcase\b[^>]*?(?:\/>|>([\s\S]*?)<\/testcase>)/g)) {
    const corpo = m[1] ?? '';
    if (/<(?:failure|error)\b/.test(corpo)) c.fail++;
    else if (/<skipped\b/.test(corpo)) c.skip++;
    else c.pass++;
  }
  return c;
}

export const contarCodigo = (rc) => (Number(rc) === 0 ? { pass: 1, fail: 0, skip: 0 } : { pass: 0, fail: 1, skip: 0 });

export function diretos(pares, ler = (f) => readFileSync(f, 'utf8')) {
  const suites = {};
  for (const p of pares) {
    const m = /^([\w.-]+)=(junit|codigo):(.+)$/.exec(p);
    if (!m) throw new Error(`par inválido: ${p} (esperado <suite>=junit:<xml> ou <suite>=codigo:<rc>)`);
    suites[m[1]] = m[2] === 'junit' ? contarJunit(ler(m[3])) : contarCodigo(m[3]);
  }
  return { suites };
}

// → lista de diferenças (vazia = paridade)
export function comparar(executor, direto) {
  const a = executor?.suites ?? {}, b = direto?.suites ?? {}, difs = [];
  const nomes = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
  if (!nomes.length) return ['nenhuma suíte nos dois lados'];
  let total = 0;
  for (const n of nomes) {
    if (!a[n]) { difs.push(`${n}: só no direto`); continue; }
    if (!b[n]) { difs.push(`${n}: só no executor`); continue; }
    for (const k of ['pass', 'fail', 'skip']) {
      if (a[n][k] !== b[n][k]) difs.push(`${n}: ${k} executor=${a[n][k]} direto=${b[n][k]}`);
      total += b[n][k] ?? 0;
    }
  }
  if (!total) difs.push('nenhum teste contado (0 == 0 não é paridade)');
  return difs;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  try {
    if (args[0] === '--diretos') {
      if (args.length < 3) throw new Error('uso: --diretos <saida.json> <suite>=junit:<xml>|codigo:<rc> …');
      writeFileSync(args[1], JSON.stringify(diretos(args.slice(2)), null, 2) + '\n');
      console.log(`paridade: contagens diretas em ${args[1]}`);
      process.exit(0);
    }
    if (args.length !== 2) throw new Error('uso: paridade.mjs <executor.json> <diretos.json>');
    const [e, d] = args.map((f) => JSON.parse(readFileSync(f, 'utf8')));
    const difs = comparar(e, d);
    for (const [n, c] of Object.entries(d.suites ?? {})) console.log(`${n}: pass ${c.pass}, fail ${c.fail}, skip ${c.skip}`);
    if (difs.length) { console.log(`paridade: FALHOU\n${difs.map((x) => `  ${x}`).join('\n')}`); process.exit(1); }
    console.log('paridade: as contagens do executor e as diretas coincidem');
  } catch (e) {
    console.error(`paridade: ${e.message}`);
    process.exit(2);
  }
}
