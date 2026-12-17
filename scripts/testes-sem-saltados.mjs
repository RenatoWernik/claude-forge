#!/usr/bin/env node
// Corre a suíte do Forge (`node --test`) e falha também quando há testes SALTADOS ou por fazer (todo): «não correu» nunca conta
// como limpo (floor-guard). Critério do P05 (o commit final de um pacote tem 0 testes saltados) e passo da CI.
// Os testes de desempenho (`*.serial.mjs`, fora do padrão do node --test) correm DEPOIS da suíte, num passo serial à parte e
// sozinhos: dentro da suíte paralela, a carga da própria suíte media-se como lentidão do portão (P08-ajustes A1, decisão do
// orquestrador de 08/12: a fasquia não muda, muda só quando se mede).
//   node scripts/testes-sem-saltados.mjs [--raiz <dir>] [--fase suite|desempenho]   (sem --fase: as duas, por esta ordem)
// Saída: 0 tudo passou e nada saltou; 1 falhas, saltados ou todo (com a lista); 2 uso errado.
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export function resumo(tap) {
  const n = (k) => Number(tap.match(new RegExp(`^# ${k} (\\d+)$`, 'm'))?.[1] ?? NaN);
  const saltados = [...tap.matchAll(/^\s*ok \d+ - (.*?) # SKIP\b(.*)$/gm)].map((m) => `${m[1]} (${m[2].trim() || 'sem motivo'})`);
  const todo = [...tap.matchAll(/^\s*(?:not )?ok \d+ - (.*?) # TODO\b.*$/gm)].map((m) => m[1]);
  return { testes: n('tests'), passou: n('pass'), falhou: n('fail'), saltados, todo, nSaltados: n('skipped'), nTodo: n('todo') };
}

// Cada `not ok` do TAP com o essencial do bloco YAML dele (location, error, expected, actual), cortado a `max` linhas por teste:
// a CI mostra a asserção que disparou, não só o nome (caso de origem: o floor-guard «saída > 2000» na CI 47997041684; também o #7:
// uma falha intermitente na CI não deixava nada para ler).
// Lê por indentação: um bloco vai do `---` ao `...` com o recuo do teste + 2, e nada lá dentro (uma mensagem com «not ok» ou
// «---») conta como teste; os subtestes vêm com o recuo deles. A ordem põe o expected/actual (curtos) antes do error (que traz
// a mensagem inteira e pode ser longa), para o corte não os levar.
const CHAVES = ['location', 'expected', 'actual', 'error'];
export function diagnosticos(tap, max = 40) {
  const ls = tap.split(/\r?\n/), out = [];
  for (let i = 0; i < ls.length; i++) {
    const m = ls[i].match(/^(\s*)(not )?ok \d+\b/);
    if (!m) continue;
    const ind = `${m[1]}  `;
    if (ls[i + 1] !== `${ind}---`) { if (m[2]) out.push(ls[i].trim()); continue; }
    let fim = i + 2;
    while (fim < ls.length && ls[fim] !== `${ind}...`) fim++;
    if (m[2]) {
      const por = {};
      let chave = null;
      for (const l of ls.slice(i + 2, fim)) {
        const k = l.startsWith(ind) && l[ind.length] !== ' ' ? l.slice(ind.length).match(/^(\w+):/) : null;
        if (k) chave = CHAVES.includes(k[1]) ? k[1] : null;
        if (chave) (por[chave] ??= []).push(`  ${l.slice(ind.length)}`.trimEnd());
      }
      const bloco = CHAVES.flatMap((c) => por[c] ?? []);
      out.push(ls[i].trim(), ...bloco.slice(0, max));
      if (bloco.length > max) out.push(`  … (mais ${bloco.length - max} linhas cortadas)`);
    }
    i = fim;
  }
  return out.join('\n');
}

// os *.serial.mjs da raiz (sem .git nem node_modules), por ordem estável
const seriais = (raiz) =>
  readdirSync(raiz, { recursive: true })
    .map(String)
    .filter((f) => f.endsWith('.serial.mjs') && !/(^|[\\/])(\.git|node_modules)[\\/]/.test(f))
    .sort();

function corre(raiz, ficheiros, nome, escrever, erro) {
  // sem NODE_TEST_CONTEXT: corrido de dentro de um teste, o node --test filho falaria com o pai em vez de escrever o TAP
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const args = ['--test', '--test-reporter=tap', ...(ficheiros ? ['--test-concurrency=1', ...ficheiros] : [])];
  const r = spawnSync(process.execPath, args, { cwd: raiz, env, encoding: 'utf8', maxBuffer: 1 << 28, windowsHide: true });
  const tap = (r.stdout ?? '') + (r.stderr ?? '');
  const s = resumo(tap);
  escrever(`${nome}: testes: ${s.testes}; passaram: ${s.passou}; falharam: ${s.falhou}; saltados: ${s.nSaltados}; todo: ${s.nTodo}\n`);
  if (Number.isNaN(s.testes)) {
    erro(`testes-sem-saltados: não encontrei o resumo do node --test (${nome}, saída ${r.status})\n${tap.slice(-2000)}\n`);
    return 1;
  }
  for (const x of s.saltados) escrever(`SALTADO ${x}\n`);
  for (const x of s.todo) escrever(`TODO ${x}\n`);
  if (r.status !== 0 || s.falhou > 0) {
    escrever(diagnosticos(tap) + '\n');
    return 1;
  }
  return s.nSaltados > 0 || s.nTodo > 0 ? 1 : 0;
}

export function main(argv, { escrever = (t) => process.stdout.write(t), erro = (t) => process.stderr.write(t) } = {}) {
  let raiz = process.cwd(), fase = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--raiz' && argv[i + 1]) raiz = argv[++i];
    else if (argv[i] === '--fase' && ['suite', 'desempenho'].includes(argv[i + 1])) fase = argv[++i];
    else {
      erro('uso: testes-sem-saltados.mjs [--raiz <dir>] [--fase suite|desempenho]\n');
      return 2;
    }
  }
  let codigo = 0;
  if (fase !== 'desempenho') codigo = Math.max(codigo, corre(raiz, null, 'suíte', escrever, erro));
  if (fase !== 'suite') {
    const fs = seriais(raiz).map((f) => join(raiz, f));
    if (fs.length) codigo = Math.max(codigo, corre(raiz, fs, 'desempenho (serial, depois da suíte)', escrever, erro));
    else if (fase === 'desempenho') {
      erro('testes-sem-saltados: --fase desempenho sem nenhum *.serial.mjs (não correu nunca conta como limpo)\n');
      codigo = 1;
    }
  }
  return codigo;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = main(process.argv.slice(2));
