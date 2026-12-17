#!/usr/bin/env node
// floor-guard (#553; P08, porte do floor-guard.mjs do projeto anterior em versão anterior): a mesma checagem do portão (nucleo/portao/floor-guard.mjs) à mão, para o implementador a correr antes do push e para o replay.
//   node forge/motor/floor-guard.mjs <revisões do git log>          ex.: HEAD --not origin/main      → saída 1 se algum commit baixa uma fasquia sem `Limiar-revisto`
//   node forge/motor/floor-guard.mjs --replay AAAA-MM-DD [AAAA-MM-DD] [--json]   os commits (sem merges) de origin/<principal> e origin/<prefixo dos lotes>* nesse intervalo
//        (ramos.principal e ramos.prefixo_lote do forge.config.json), com as barragens e os `incertos`; a pasta dos prompts vem do campo `prompts`
//   node forge/motor/floor-guard.mjs --corre -- <comando> [args]    corre uma verificação; ferramenta ausente ou saída 2 = «não correu» (saída 3), uma falha = 1, limpa = 0
// Saída: 0 limpo; 1 há commits barrados (ou a verificação falhou); 2 erro de uso ou diff por ler; 3 a verificação não correu.
import { spawnSync } from 'node:child_process';
import { aLancar } from './executor.mjs';
import { avaliaFloorGuard, classificaVerificacao, commitsDe, relatorioFloorGuard } from '../portao/floor-guard.mjs';
import { lerConfig } from '../portao/portao.mjs';
import { fasquiasDoProjeto } from '../portao/fasquias.mjs';

const args = process.argv.slice(2);
const top = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8', windowsHide: true }).stdout.trim();

try {
  if (args[0] === '--corre') {
    const cmd = args.slice(args[1] === '--' ? 2 : 1);
    if (!cmd.length) throw new Error('uso: --corre -- <comando> [args]');
    let r; // o mesmo lançamento do executor: um .cmd do Windows (o lançador de uma ferramenta) corre pelo cmd; um comando que o PATH não acha é «não correu»
    try { const { exe, args: a, shell } = aLancar(cmd, process.env, process.cwd()); r = spawnSync(exe, a, { encoding: 'utf8', windowsHide: true, shell }); } catch (e) { r = { error: Object.assign(new Error(e.message), { code: 'ENOENT' }) }; }
    process.stdout.write(r.stdout ?? ''); process.stderr.write(r.stderr ?? '');
    const v = classificaVerificacao(r);
    if (v.veredito !== 'limpo') console.error(`floor-guard: ${v.motivo}`);
    process.exitCode = { limpo: 0, falhou: 1, 'nao-correu': 3 }[v.veredito];
  } else {
    const replay = args[0] === '--replay', json = args.includes('--json'), config = lerConfig(top);
    if (replay && !/^\d{4}-\d\d-\d\d$/.test(args[1] ?? '')) throw new Error('uso: --replay AAAA-MM-DD [AAAA-MM-DD] [--json]');
    const pos = args.filter((a) => a !== '--json');
    const revisoes = replay
      ? [`--since=${pos[1]}`, ...(pos[2] ? [`--until=${pos[2]}`] : []), `origin/${config.principal}`, `--glob=refs/remotes/origin/${config.prefixoLote}*`]
      : pos.length ? pos : (() => { throw new Error('uso: <revisões do git log> | --replay AAAA-MM-DD [AAAA-MM-DD] | --corre -- <comando>'); })();
    const commits = commitsDe(top, ...revisoes), fg = avaliaFloorGuard(commits, { prompts: config.prompts, fasquias: fasquiasDoProjeto(top) });
    if (json) console.log(JSON.stringify({ commits: commits.length, ...fg }, null, 1));
    else {
      const r = relatorioFloorGuard(fg);
      console.log(`floor-guard: ${commits.length} commits lidos; ${fg.barrados.length} barrados, ${fg.revistos.length} revistos (com Limiar-revisto), ${fg.incertos.length} números alterados sem direção decidida`);
      if (r.barrados) console.log(`BARRADOS:\n${r.barrados}`);
      if (r.revistos) console.log(`REVISTOS:\n${r.revistos}`);
    }
    process.exitCode = fg.barrados.length ? 1 : 0;
  }
} catch (e) { // P08-ajustes: acima de 2000 commits no replay, a saída é um intervalo mais curto (o replay não é um push)
  console.error(e.total !== undefined && args[0] === '--replay' ? `floor-guard: ${e.total} commits no intervalo, acima do limite de ${e.limite}; encurte o intervalo (--replay <de> <até>).` : e.message);
  process.exitCode = 2;
}
