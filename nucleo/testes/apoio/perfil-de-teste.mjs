// O perfil de teste do núcleo (P19a, P19b; ADR-0020): o que o núcleo deixou de nomear (os formatos pytest e Playwright, a tradução do lançador da CI, os
// partilhados, os globs sensíveis ao Windows, os marcadores do floor-guard e os dados do portão) declarado como dados em fixtures/perfil-de-teste/.
// - instalaPerfilDeTeste(raiz) (P19b): põe-no em <raiz>/forge/perfis/perfil-de-teste/ e no `perfil_stack` do forge.config.json (que cria, se faltar), sem
//   versionar a pasta do perfil (.git/info/exclude, quando a raiz é um repositório): o corpus do P07/P08 corre com ele e dá o mesmo veredito.
// - instalaPerfilNoRepo(raiz, nome) (P19a): copia a pasta inteira (com os ganchos isolar-*.mjs) para <raiz>/forge/perfis/<nome>/, para ser versionada com o
//   repositório sintético (as worktrees descartáveis do merge verificado veem-na); o `perfil_stack` desses repositórios é «t».
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatosDoPerfil } from '../../motor/formatos.mjs';

export const PASTA_PERFIL_TESTE = fileURLToPath(new URL('../fixtures/perfil-de-teste/', import.meta.url));
export const FICHEIRO_PERFIL_DE_TESTE = join(PASTA_PERFIL_TESTE, 'perfil.json');
export const PERFIL_DE_TESTE = JSON.parse(readFileSync(FICHEIRO_PERFIL_DE_TESTE, 'utf8'));
export const PERFIL_TESTE = PERFIL_DE_TESTE;
export const FORMATOS = formatosDoPerfil(PERFIL_DE_TESTE);
export const FASQUIAS_DE_TESTE = [{ ...PERFIL_DE_TESTE.fasquias, perfil: PERFIL_DE_TESTE.nome }];
export const DADOS_DE_TESTE = { fasquias: FASQUIAS_DE_TESTE, portao_dados: [{ ...PERFIL_DE_TESTE.portao_dados, perfil: PERFIL_DE_TESTE.nome }] };

export function instalaPerfilDeTeste(raiz) {
  const pasta = join(raiz, 'forge', 'perfis', PERFIL_DE_TESTE.nome);
  mkdirSync(pasta, { recursive: true });
  cpSync(PASTA_PERFIL_TESTE, pasta, { recursive: true });
  const f = join(raiz, 'forge.config.json');
  const c = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : {};
  c.perfil_stack = PERFIL_DE_TESTE.nome;
  writeFileSync(f, JSON.stringify(c));
  const exclude = join(raiz, '.git', 'info', 'exclude');
  if (existsSync(join(raiz, '.git', 'info'))) appendFileSync(exclude, '\n/forge/perfis/\n');
  return raiz;
}

export function instalaPerfilNoRepo(raiz, nome = 't') {
  cpSync(PASTA_PERFIL_TESTE, join(raiz, 'forge', 'perfis', nome), { recursive: true });
}
