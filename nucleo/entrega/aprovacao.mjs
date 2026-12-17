// O histórico é do run atual. Uma nova tentativa partilha esse histórico e precisa de outro dispatch.
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lerConfig } from '../config.mjs';
import { ehPrincipal } from '../principal.mjs';

export function validarAprovacao(env, head, principal, aprovacoes) {
  if (env.GITHUB_EVENT_NAME !== 'workflow_dispatch' || env.GITHUB_REF !== `refs/heads/${principal}` || env.GITHUB_RUN_ATTEMPT !== '1')
    throw new Error('inicie uma nova execução manual na principal');
  if (!/^[0-9a-f]{40}$/.test(head) || head !== env.GITHUB_SHA || head !== env.FORGE_ENTREGA_SHA || env.FORGE_ENTREGA_CI !== 'success')
    throw new Error('a suíte e a autorização precisam corresponder ao commit completo selecionado');
  const revisoes = aprovacoes.filter(r => r.environments?.some(e => e.name === 'producao'));
  if (!env.GITHUB_ACTOR || !revisoes.length || revisoes.some(r => r.state !== 'approved' || !r.user?.login ||
      r.user.login.toLowerCase() === env.GITHUB_ACTOR.toLowerCase()))
    throw new Error('exija uma aprovação independente para o ambiente producao nesta execução');
}

export async function verificarExecucao(raiz, env = process.env) {
  const { GITHUB_TOKEN: token, GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: id } = env;
  if (!token || !repo || !/^\d+$/.test(id)) throw new Error('falta acesso de leitura à execução no GitHub Actions');
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: raiz, encoding: 'utf8', windowsHide: true }).trim();
  const r = await fetch(`https://api.github.com/repos/${repo}/actions/runs/${id}/approvals`, {
    headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(15000)
  });
  if (!r.ok) throw new Error(`histórico de aprovações indisponível (${r.status})`);
  validarAprovacao(env, head, lerConfig(raiz).ramos.principal, await r.json());
}

if (ehPrincipal(import.meta.url)) {
  verificarExecucao(process.cwd()).catch(e => { console.error(`entrega: ${e.message}`); process.exitCode = 1; });
}
