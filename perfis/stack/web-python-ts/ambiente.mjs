// Gancho `ambiente.gancho` do perfil web-python-ts (P19; o -SoAmbiente do suite-completa.ps1 do projeto anterior, D-0108): sobe o banco de testes a partir do
// serviço do compose do perfil (compose-teste.yml: 300 ligações, tmpfs), num projeto compose por worktree, e devolve o ambiente das suítes. Chamado
// pelo forge/motor/suite.mjs (e pelo --so-ambiente) com { raiz, projeto, estado, garantePorta, env }; nunca lança: um problema volta em `problemas`.
//   env devolvido: FORGE_TEST_CONTAINER (o contentor deste projeto), FORGE_TEST_DATABASE_URL (a URL de testes, que o preflight do perfil confere)
// A senha é a variável sintética FORGE_TEST_SENHA do estado da worktree (ambiente.variaveis_sinteticas do perfil.json), nunca um valor real.
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const COMPOSE = join(dirname(fileURLToPath(import.meta.url)), 'compose-teste.yml');
export const SERVICO = 'banco-teste';

export async function ambiente({ projeto, estado = {}, garantePorta, env = process.env, correr = spawnSync, docker = env.FORGE_DOCKER || 'docker' }) {
  const senha = estado.sinteticas?.FORGE_TEST_SENHA;
  if (!senha) return { problemas: ['ambiente (web-python-ts): falta a variável sintética FORGE_TEST_SENHA no estado da worktree (.forge/ambiente-teste.json). Correção: corra node forge/motor/suite.mjs --so-ambiente, que a gera'] };
  const porta = await garantePorta();
  const contentor = `${projeto}-banco`;
  const envCompose = { ...env, FORGE_TEST_CONTAINER: contentor, FORGE_TEST_PORTA: String(porta), FORGE_TEST_SENHA: senha };
  const args = ['compose', '-f', COMPOSE, '-p', projeto, '--profile', 'teste', 'up', '-d', '--wait', SERVICO];
  const r = correr(docker, args, { env: envCompose, encoding: 'utf8', windowsHide: true, timeout: 300000 });
  if (r.error || r.status !== 0) {
    const porque = r.error ? r.error.message : `saída ${r.status}: ${String(r.stderr ?? '').trim().split('\n').slice(-3).join(' | ')}`;
    return { problemas: [`ambiente (web-python-ts): o banco de testes não subiu (${docker} ${args.join(' ')}; ${porque}). Correção: confirme que o Docker está a correr e repita; um contentor à mão nunca (o portão barra-o)`] };
  }
  return { env: { FORGE_TEST_CONTAINER: contentor, FORGE_TEST_DATABASE_URL: `postgresql://forge:${encodeURIComponent(senha)}@127.0.0.1:${porta}/forge_teste` }, problemas: [] };
}
