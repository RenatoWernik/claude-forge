// Os nomes que os testes do flaky usam (o `k` do critico-infra-01-r0-comum.mjs do projeto anterior), servidos pelo apoio do Forge: assim os corpos dos
// testes portados ficam iguais aos do projeto anterior.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lancaExecutor, lerJson, manifesto, mataArvore, pasta, repo } from './executor-real.mjs';
import { SEGREDOS, TITULO_ISSUE, ambienteComGh, atualizacoes, criacoes, ghFalso, reaberturas, relatorioPlaywright } from './gh-falso.mjs';

export const RAIZ = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
export const TESTES = fileURLToPath(new URL('..', import.meta.url));
export const SCRIPT = { flaky: 'perfis/stack/web-python-ts/flaky.mjs' }; // P19a: o leitor do relatório do E2E é o gancho `flaky` do perfil // relativo à RAIZ, como no projeto anterior (os testes fazem join(RAIZ, SCRIPT.flaky))
export const VAR = { modoLote: 'FORGE_MODO_LOTE', vagasDir: 'FORGE_VAGAS_DIR' };
export const ambiente = ambienteComGh;
export async function correExecutor(raiz, env, { args, ms = 200000 } = {}) {
  const p = lancaExecutor(raiz, env, args);
  const t = setTimeout(() => mataArvore(p.pid), ms);
  const rc = await p.fim;
  clearTimeout(t);
  return { rc, saida: p.saida };
}
export { SEGREDOS, TITULO_ISSUE, atualizacoes, cpSync, criacoes, existsSync, ghFalso, join, lerJson, manifesto, mkdirSync, pasta, reaberturas, readdirSync, relatorioPlaywright, repo, spawnSync, writeFileSync };
