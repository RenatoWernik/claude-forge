// B2: verificação da política de risco no portão quando um push altera a principal.
// Autónomo: só importa da pasta do portão e node: (a cópia em uso fica sozinha em .forge/hooks/portao/).
// Ilegível = barrado (ranhura com bloqueiaEmErro: true): falha do git ou falta do verificador quando há política barra o push.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { dentroDeRepositorio, dentroDoPrazo, erroGit, existeRef, git as gitPadrao, ramoEstrito, topoDe } from '../git.mjs';
import { pushParaMain } from './achados.mjs';

export function riscoNoPush(cmd, ctx) {
  const g = ctx.git ?? gitPadrao;
  const principal = ctx.config?.principal ?? 'main';
  const ramo = (d) => (dentroDeRepositorio(d) ? ramoEstrito(d, g) : '');
  const pushes = pushParaMain(cmd, ctx.cwd, ramo, principal, { literais: true })
    .filter(({ dir, incerto }) => !incerto && dentroDeRepositorio(dir));
  const maus = [];
  const refRemota = `refs/remotes/origin/${principal}`;
  for (const { dir, src } of pushes) {
    const top = topoDe(dir, g);
    if (!existeRef(top, refRemota, g)) continue;
    const rMain = g(top, 'rev-parse', '--verify', `${refRemota}^{commit}`);
    if (rMain.status !== 0 || rMain.error) throw erroGit(`o commit de origin/${principal}`, rMain);
    const remoteMainSha = rMain.stdout.trim();
    const rPol = g(top, '--no-replace-objects', 'ls-tree', '--full-tree', '--name-only', remoteMainSha, '--', 'forge.risco.json');
    if (rPol.status !== 0 || rPol.error) throw erroGit(`a política de risco em origin/${principal}`, rPol);
    if (!rPol.stdout.trim()) continue;
    const script = [join(top, 'forge', 'motor', 'risco.mjs'), join(top, 'nucleo', 'motor', 'risco.mjs')].find((f) => existsSync(f));
    if (!script) {
      maus.push(`origin/${principal} tem forge.risco.json, mas falta o verificador em forge/motor/risco.mjs ou nucleo/motor/risco.mjs`);
      continue;
    }
    const rSrc = g(top, 'rev-parse', '--verify', '--end-of-options', `${src}^{commit}`);
    if (rSrc.status !== 0 || rSrc.error) throw erroGit(`o commit de origem «${src}»`, rSrc);
    const srcSha = rSrc.stdout.trim();
    if (srcSha === remoteMainSha) continue;
    const r = dentroDoPrazo(process.execPath, [script, 'verificar', remoteMainSha, srcSha, '--raiz', top], { cwd: top, timeout: 15000 });
    if (r.error || r.status !== 0) {
      const detalhe = String(r.error?.message || r.stderr || r.stdout || `saída ${r.status}`).trim().split('\n')[0];
      maus.push(`${src} → ${principal}: ${detalhe}`);
    }
  }
  return maus;
}

const MSG_RISCO_PUSH = (maus, principal) => `portão: push para ${principal} barrado (verificação de risco):\n  ${maus.join('\n  ')}\n`
  + 'Gere o desafio e registe o veredito independente antes de enviar: `node forge/motor/risco.mjs desafio <destino> <origem>` e `node forge/motor/risco.mjs aceitar <destino> <origem> <parecer.json>` (ou `nucleo/motor/risco.mjs` no próprio Forge).';

export const REGRA_RISCO_PUSH = {
  nome: 'risco-push',
  testaTudo: (cmd, ctx) => { const maus = riscoNoPush(cmd, ctx); return maus.length ? maus : false; },
  msg: (maus, ctx) => MSG_RISCO_PUSH(maus, ctx.config?.principal ?? 'main'),
};
