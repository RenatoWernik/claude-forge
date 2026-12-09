#!/usr/bin/env node
// Lançador de uma unidade do executor (P04c). Em POSIX o motor lança cada unidade por aqui, para que ela não lhe sobreviva: lança-o num grupo de
// processos próprio (detached), de que ele é o líder, e o comando corre nesse grupo. No Windows o motor não o usa (o taskkill /T leva a árvore), mas o
// lançador corre lá na mesma (os testes provam-no nos dois sistemas): a árvore dele é a da unidade.
//   node nucleo/motor/unidade.mjs --motor <pid> --nonce <nonce do motor> --limite-ms <ms> --cmd <{"exe","args","shell"} em JSON>
// - corre o comando (o exe, os args e o shell que o motor resolveu com aLancar) com o cwd e o env que recebeu; o stdout e o stderr são os mesmos
//   (herdados, byte a byte) e sai com o código do comando, ou morre pelo mesmo sinal: as contagens e os estados do executor não mudam;
// - diz ao motor, pelo canal IPC, o PID do comando ({pid}: é o `pid` que o resultado grava) ou o erro de arranque ({erro, sincrono});
// - de 5 em 5 s vigia o motor (o PID morreu ou, em POSIX, o pai mudou: o motor morreu e o lançador foi adotado) e, se morreu, mata o grupo;
// - aplica ele próprio o limite (mata o grupo quando passa), para não depender do temporizador do motor. O motor passa-lhe o limite_s mais uma
//   folga, para que o temporizador do motor (o que marca «limite») chegue primeiro; este é a rede de segurança sem motor.
// Matar o grupo: em POSIX SIGKILL a -PID do lançador (ele incluído); no Windows taskkill /T à árvore do comando. Nunca por nome.
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

export const VIGIA_MS = 5000;
const win = process.platform === 'win32';

export function lerArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i += 2) {
    const [k, v] = [argv[i], argv[i + 1]];
    if (v === undefined) throw new Error(`${k} precisa de um valor`);
    if (k === '--motor') o.motor = +v;
    else if (k === '--nonce') o.nonce = v;
    else if (k === '--limite-ms') o.limiteMs = +v;
    else if (k === '--cmd') o.cmd = JSON.parse(v);
    else throw new Error(`argumento desconhecido: ${k}`);
  }
  if (!(Number.isInteger(o.motor) && o.motor > 0)) throw new Error('--motor: o PID do motor');
  if (!o.nonce) throw new Error('--nonce: o nonce do motor');
  if (!(o.limiteMs > 0)) throw new Error('--limite-ms: milissegundos > 0');
  if (typeof o.cmd?.exe !== 'string' || !Array.isArray(o.cmd.args)) throw new Error('--cmd: {"exe", "args", "shell"}');
  return o;
}

const vivo = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

// uma mensagem ao motor; sem canal (o lançador corrido à mão), um erro vai ao stderr
function avisa(msg, depois = () => {}) {
  if (!process.send || !process.connected) { if (msg.erro) process.stderr.write(`${msg.erro}\n`); return depois(); }
  try { process.send(msg, () => depois()); } catch { depois(); }
}

function main(argv) {
  let o;
  try { o = lerArgs(argv); } catch (e) { process.stderr.write(`unidade: ${e.message}\n`); process.exit(2); }
  const env = { ...process.env };
  delete env.NODE_CHANNEL_FD; delete env.NODE_CHANNEL_SERIALIZATION_MODE; // o canal é só do lançador
  let filho;
  try {
    filho = spawn(o.cmd.exe, o.cmd.args, { env, stdio: ['ignore', 'inherit', 'inherit'], shell: !!o.cmd.shell, windowsHide: true });
  } catch (e) { // o motor grava-o como «arranque falhado», como quando era ele a lançar
    return avisa({ erro: String(e.message ?? e), sincrono: true }, () => process.exit(1));
  }
  let fim = false;
  const mataGrupo = () => {
    if (fim) return;
    if (win) { if (filho.pid) spawnSync('taskkill', ['/PID', String(filho.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); return; }
    try { process.kill(-process.pid, 'SIGKILL'); } catch { // não é líder de grupo (lançado sem detached): só o comando
      try { filho.kill('SIGKILL'); } catch { /* já morreu */ }
    }
  };
  const pai = process.ppid;
  const vigia = setInterval(() => { if (!vivo(o.motor) || (!win && process.ppid !== pai)) mataGrupo(); }, VIGIA_MS);
  const relogio = setTimeout(mataGrupo, o.limiteMs);
  if (filho.pid) avisa({ pid: filho.pid }, () => { try { process.disconnect(); } catch { /* o motor já fechou o canal */ } });
  filho.on('error', (e) => { // o spawn falhou depois de lançar (p. ex. ENOENT): o motor grava o erro, como antes
    fim = true; clearInterval(vigia); clearTimeout(relogio);
    avisa({ erro: String(e) }, () => process.exit(1));
  });
  filho.on('exit', (codigo, sinal) => {
    fim = true; clearInterval(vigia); clearTimeout(relogio);
    if (codigo !== null) process.exit(codigo);
    process.removeAllListeners(sinal);
    try { process.kill(process.pid, sinal); } catch { /* sinal que não se reenvia */ }
    setTimeout(() => process.exit(1), 1000); // um sinal ignorado pelo node (SIGPIPE): sai com erro
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) main(process.argv.slice(2));
