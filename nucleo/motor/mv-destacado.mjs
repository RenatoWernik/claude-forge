// O laço do merge verificado destacado da sessão (pacote P10b; porta do `lancaDestacado`/`registaFim` do merge-verificado.mjs do projeto anterior, #484 critério 3).
// `--destacado`: o merge verificado relança-se a si próprio num processo à parte (detached, sem terminal e sem janela, saída num log em
// <raiz>/.forge/merge-verificado/execucoes/) e volta já; um reinício da sessão do agente (ou o fecho do terminal) já não mata o laço das horas.
// O filho leva `--execucao <registo.json>` na linha de comando (é como se vê no gestor de tarefas) e escreve lá `fim` e `codigo` em TODAS as saídas.
//   lancaDestacado(argv, { raiz, script, lanca?, agora? }) → { id, pid, log, registo }   (argv já sem --destacado)
//   registaFim(argv, codigo)                                                          (o ponto de entrada do merge-verificado.mjs, em cada saída)
import { spawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const lerJson = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return {}; } };

export function lancaDestacado(argv, { raiz, script, lanca = spawn, agora = new Date() }) {
  const pasta = join(raiz, '.forge', 'merge-verificado', 'execucoes'), id = `${agora.toISOString().replace(/[:.]/g, '-')}-${process.pid}`;
  const log = join(pasta, `${id}.log`), registo = join(pasta, `${id}.json`);
  mkdirSync(pasta, { recursive: true });
  const filho = argv.filter((a) => a !== '--destacado');
  writeFileSync(registo, JSON.stringify({ id, argv: filho, log, inicio: agora.toISOString() }, null, 1)); // antes do filho: um filho que sai já encontra o registo
  const fd = openSync(log, 'a');
  try {
    const p = lanca(process.execPath, [script, ...filho, '--execucao', registo], { detached: true, stdio: ['ignore', fd, fd], windowsHide: true, cwd: process.cwd() });
    p.unref();
    writeFileSync(registo, JSON.stringify({ ...lerJson(registo), pid: p.pid }, null, 1)); // junta o pid ao que lá estiver (o `fim` de um filho rápido fica)
    return { id, pid: p.pid, log, registo };
  } finally { closeSync(fd); }
}

// o filho escreve o fim e o código de saída no seu registo (melhor esforço: sem `--execucao`, ou sem disco, nada)
export function registaFim(argv, codigo, agora = new Date()) {
  const i = argv.indexOf('--execucao');
  if (i < 0 || !argv[i + 1]) return;
  try { const f = resolve(argv[i + 1]); writeFileSync(f, JSON.stringify({ ...lerJson(f), fim: agora.toISOString(), codigo }, null, 1)); } catch { /* o registo é melhor esforço */ }
}
