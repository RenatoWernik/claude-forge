// Um git que falha no `log` (P08-ajustes, A4): por timeout, por estouro do maxBuffer, com r.error (o executável não existe) ou com estado ≠ 0, sempre
// com o resultado real do spawnSync dessa falha (não um objeto inventado). Duas formas de uso:
//  - nos testes, gitFalso(modo, git): o git do contexto do portão (opção `git` de avalia), que falha só no `log` e passa o resto ao git dado;
//  - num processo à parte (o CLI do floor-guard): `node --require <este ficheiro>` com FALHA_GIT_LOG=<modo> troca o spawnSync do node:child_process
//    (também nas importações ESM, por syncBuiltinESMExports) por um que falha em cada `git ... log`. Só os testes carregam este ficheiro.
'use strict';
const cp = require('node:child_process');
const real = cp.spawnSync;
const MODOS = {
  timeout: () => real(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { encoding: 'utf8', timeout: 100 }),
  enobufs: (args) => real('git', args, { encoding: 'utf8', maxBuffer: 16 }),
  erro: (args) => real('git-que-nao-existe-p08a4', args, { encoding: 'utf8' }),
  estado: (args) => real('git', [...args, '--opcao-que-nao-existe-p08a4'], { encoding: 'utf8' }),
};
exports.MODOS = Object.keys(MODOS);
exports.gitFalso = (modo, git) => (dir, ...a) => (a[0] === 'log' ? MODOS[modo](['-C', dir, ...a]) : git(dir, ...a));

const modo = process.env.FALHA_GIT_LOG;
if (modo) {
  if (!MODOS[modo]) throw new Error(`FALHA_GIT_LOG desconhecido: ${modo}`);
  cp.spawnSync = (exe, args = [], opcoes) => (exe === 'git' && args.includes('log') ? MODOS[modo](args) : real(exe, args, opcoes));
  require('node:module').syncBuiltinESMExports();
}
