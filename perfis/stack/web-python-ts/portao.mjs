// As regras do portão do perfil web-python-ts (P19; ranhura «perfil» do P07: o núcleo lê-as do campo `portao` do perfil.json). Porta das regras 1,
// 2 e 4a (#483) do portao-original.mjs do projeto anterior:
//   1. `docker run`/`create` de uma imagem do banco: o contentor de testes nasce do serviço do compose do perfil (300 ligações, tmpfs), nunca à
//      mão (no projeto anterior, um contentor à mão nasceu com max_connections=100 e a suíte pendurou);
//   2. `git push` com uma fronteira de importação quebrada (fronteiras.py + fronteiras.json do perfil instalado);
//   4a. `docker rm` de um contentor de teste sem -v: a imagem do banco declara um VOLUME, e um `rm` sem -v deixa um volume anónimo órfão (no projeto anterior,
//      224 volumes e 22,3 GB). O -v só apaga os volumes anónimos DESSE contentor, nunca os com nome. Não cobre um nome em variável nem
//      `docker compose rm` (o banco do compose corre em tmpfs).
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const AQUI = dirname(fileURLToPath(import.meta.url));
export const DOCKER_RUN = /^docker(?:\.exe)?\s+(?:container\s+)?(?:run|create)\b/i;
export const IMAGEM_BANCO = /\b(?:postgres|pgvector)\b/i;
export const RM_CONTENTOR = /^docker(?:\.exe)?\s+(?:container\s+)?(?:rm|remove)\b/i;
// os contentores de teste do Forge: <prefixo>-teste-<slug> (o projeto compose do suite.mjs e do limpar-testes) e os *-pg de um teste
const NOME_CONTENTOR_TESTE = /(?:^|\s)(?!-)(?:[\w.-]*-teste-[\w.-]*|[\w.-]*-pg)(?=\s|$)/i;
const COM_VOLUMES = /(?:^|\s)(?:-[a-zA-Z]*v[a-zA-Z]*|--volumes)(?=\s|$)/;

// as violações das fronteiras de importação (texto) ou null; python = FORGE_PYTHON ou o do PATH. Uma ferramenta ausente não barra (como no projeto anterior:
// só a saída 5 do fronteiras.py conta).
export function fronteiras(raiz, { python = process.env.FORGE_PYTHON || (process.platform === 'win32' ? 'python' : 'python3'), script = join(AQUI, 'fronteiras.py'), correr = spawnSync } = {}) {
  if (!existsSync(script)) return null;
  const r = correr(python, [script, '--raiz', raiz], { encoding: 'utf8', windowsHide: true, timeout: 30000, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
  return r.status === 5 ? String(r.stdout).trim() : null;
}

export const REGRAS = [
  {
    nome: 'contentor-de-testes-a-mao',
    testa: (s) => DOCKER_RUN.test(s) && IMAGEM_BANCO.test(s),
    msg: 'portão (perfil web-python-ts): não crie o contentor de testes à mão (`docker run`): nasceria sem as 300 ligações e sem tmpfs, e a suíte pendura. '
      + 'Use `node forge/motor/suite.mjs --so-ambiente`, que o cria a partir do serviço do compose do perfil (um projeto compose por worktree) e exporta '
      + 'FORGE_TEST_CONTAINER e FORGE_TEST_DATABASE_URL.',
  },
  {
    nome: 'rm-de-contentor-de-teste-sem-volumes',
    testa: (s) => RM_CONTENTOR.test(s) && NOME_CONTENTOR_TESTE.test(s) && !COM_VOLUMES.test(s),
    msg: 'portão (perfil web-python-ts): use `docker rm -f -v <contentor>` para um contentor de teste (`*-teste-*`, `*-pg`): a imagem do banco declara um VOLUME e '
      + 'um `rm` sem `-v` deixa um volume anónimo órfão (#483). O `-v` só apaga os volumes anónimos desse contentor, nunca os com nome. Para limpar o '
      + 'ambiente de uma worktree: `node forge/motor/limpar-testes.mjs --slug <slug>`.',
  },
  {
    nome: 'fronteira-de-importacao',
    push: true,
    testaTudo: (_cmd, ctx) => fronteiras(ctx.raiz),
    msg: (det) => `portão (perfil web-python-ts): fronteira de importação quebrada (forge/perfis/web-python-ts/fronteiras.json):\n${det}`,
  },
];
