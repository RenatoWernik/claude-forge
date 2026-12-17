// Apoio dos testes da CI (P13): o repositório sintético dos testes do projeto anterior (mv-ci, mv-ci-failfast-548, suite-ci-626) com o layout de um projeto instalado
// (forge.config.json, forge/suites.json, forge/mapa-suites.json com os grupos backend em api/ e frontend em web/, o workflow do Forge) e uma origem local
// nua, sem rede; a leitura do resultado da CI e dos ramos `junta-*` que ficaram na origem.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { CMD, emProcessoOuErro, espera, repo as repoMv } from './mv-repo.mjs';
import { instalaPerfilNoRepo } from './perfil-de-teste.mjs';

export const FLUXO = '.github/workflows/suite.yml';
export const FLUXO_FORGE = 'jobs:\n  unidade:\n    runs-on: ${{ github.event.inputs.runner || matrix.runner || vars.FORGE_RUNNER || \'ubuntu-latest\' }}\n';
export const FLUXO_ANTIGO = 'jobs:\n  unidade:\n    runs-on: ubuntu-latest\n';
export const MAPA = { versao: 2, sempre: {}, grupos: { backend: { raiz: 'api' }, frontend: { raiz: 'web' } }, neutros: [] };
export const manifesto = (suites, extra = {}) => ({ versao: 1, paralelo: 1, vagas_globais: 2, carga_sensivel: 1, orcamento_s: 60, env: {}, suites, ...extra });
const opcoes = { encoding: 'utf8', windowsHide: true };

export function ambiente(prefixo, m, extras = {}) {
  const d = mkdtempSync(join(tmpdir(), prefixo)), origem = `${d}-origin`;
  const g = (cwd, ...a) => { const r = spawnSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { ...opcoes, windowsHide: true }); assert.equal(r.status, 0, `git ${a.join(' ')}: ${r.stderr}`); return r.stdout.trim(); };
  const escreve = (rel, txt) => { mkdirSync(dirname(join(d, rel)), { recursive: true }); writeFileSync(join(d, rel), txt); };
  spawnSync('git', ['init', '-q', '--bare', origem], { ...opcoes, windowsHide: true });
  g(tmpdir(), 'init', '-q', '-b', 'base', d);
  escreve('forge.config.json', JSON.stringify({ versao: 1, projeto: { nome: 't' }, perfil_stack: 't' }));
  escreve('forge/suites.json', JSON.stringify(m));
  escreve('forge/mapa-suites.json', JSON.stringify(MAPA));
  escreve(FLUXO, FLUXO_FORGE);
  instalaPerfilNoRepo(d); // os formatos, o salto por plataforma e a tradução do lançador que o núcleo não nomeia (P19a)
  for (const [f, t] of Object.entries(extras)) escreve(f, t);
  escreve('.gitignore', '.forge/\n');
  g(d, 'add', '.'); g(d, 'commit', '-q', '-m', 'base'); g(d, 'remote', 'add', 'origin', origem);
  return { d, origem, g, escreve, limpa: () => { for (const x of [d, origem]) rmSync(x, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } };
}

export const shaNaOrigem = (r, ramo) => spawnSync('git', ['-C', r.origem, 'rev-parse', `refs/heads/${ramo}`], { ...opcoes, windowsHide: true }).stdout.trim();
export const ramosJunta = (r) => spawnSync('git', ['-C', r.origem, 'branch', '--list', 'junta-*'], { ...opcoes, windowsHide: true }).stdout.trim();
export const lerResultadoCi = (w) => { const p = join(w, '.forge', 'resultados'); return readdirSync(p).filter((n) => n.startsWith('ci-')).map((n) => JSON.parse(readFileSync(join(p, n), 'utf8')))[0]; };
// (projeto anterior merge-verificado-ci-546 e -failfast-548) o repositório do merge verificado (apoio/mv-repo.mjs) com o workflow do Forge e uma origem local, e um
// `gh` falso que corre o comando de cada unidade pedida num clone do commit do ramo despachado, como o runner faria: o veredito sai de testes reais.
// `emCurso`: a 1.ª sondagem de cada run diz «em curso» (com os jobs já acabados), para o vigia do fail-fast ver o vermelho a meio.
export function repoComCi(yml = FLUXO_FORGE, { emCurso = false } = {}) {
  const r = repoMv(), origem = `${r.d}-origin`, clones = [], runs = [], cancelados = [];
  r.escreve(FLUXO, yml); r.g('add', '.'); r.g('commit', '-q', '-m', 'workflow');
  spawnSync('git', ['init', '-q', '--bare', origem], { ...opcoes, windowsHide: true }); r.g('remote', 'add', 'origin', origem);
  const semContexto = { ...process.env }; delete semContexto.NODE_TEST_CONTEXT; // sob um `node --test` o filho recusar-se-ia a correr
  const estado = { quebrado: false };
  const gh = (args) => {
    const ok = (o) => ({ status: 0, stdout: typeof o === 'string' ? o : JSON.stringify(o), stderr: '' });
    if (args[0] === 'workflow') { if (estado.quebrado) return { status: 1, stdout: '', stderr: 'HTTP 403: spending limit' }; runs.push({ id: 100 + runs.length, ramo: args[args.indexOf('--ref') + 1], unidades: args[args.indexOf('-f') + 1].replace('unidades=', '').split(',') }); return ok(''); }
    const run = (id) => runs.find((x) => x.id === +id) ?? runs.find((x) => x.ramo === args[args.indexOf('--branch') + 1]);
    if (args[1] === 'list') { const x = run(0); return ok([{ databaseId: x.id, headSha: spawnSync('git', ['-C', origem, 'rev-parse', `refs/heads/${x.ramo}`], { ...opcoes, windowsHide: true }).stdout.trim() }]); }
    if (args[1] === 'view') {
      const x = run(args[2]);
      if (!x.jobs) {
        const dir = mkdtempSync(join(tmpdir(), 'mv-ci-clone-')); clones.push(dir);
        spawnSync('git', ['clone', '-q', '--branch', x.ramo, origem, dir], { ...opcoes, windowsHide: true });
        x.jobs = x.unidades.map((n, i) => {
          const c = JSON.parse(readFileSync(join(dir, 'forge/suites.json'), 'utf8')).suites.find((s) => s.nome === n).comando, p = spawnSync(c[0], c.slice(1), { cwd: dir, encoding: 'utf8', env: semContexto, windowsHide: true });
          x.logs = { ...x.logs, [x.id * 100 + i + 1]: `2026-12-05T10:00:00.0000000Z + ${c.join(' ')}\n${p.stdout}` };
          return { databaseId: x.id * 100 + i + 1, name: `unidade: ${n}`, status: 'completed', conclusion: p.status === 0 ? 'success' : 'failure', startedAt: '2026-12-05T10:00:00Z', completedAt: '2026-12-05T10:02:00Z', steps: [{ name: n, status: 'completed', conclusion: p.status === 0 ? 'success' : 'failure' }] };
        });
      }
      x.sondagens = (x.sondagens ?? 0) + 1;
      const fim = !emCurso || x.sondagens > 1;
      return ok({ status: fim ? 'completed' : 'in_progress', conclusion: fim ? 'success' : null, url: `https://github.com/x/y/actions/runs/${x.id}`, createdAt: '2026-12-05T10:00:00Z', updatedAt: '2026-12-05T10:03:00Z', jobs: x.jobs });
    }
    if (args[0] === 'run' && args[1] === 'cancel') { cancelados.push(args[2]); return ok(''); }
    if (args[0] === 'api') { const job = /jobs\/(\d+)/.exec(args[1])[1]; return ok(runs.flatMap((x) => (x.logs?.[job] ? [x.logs[job]] : [])).at(-1) ?? ''); }
    return { status: 1, stdout: '', stderr: 'gh falso' };
  };
  const limpa = r.limpa;
  // o merge verificado no processo do teste, com o CI pelo gh falso (o origin não é o GitHub: `viavel` dispensa a verificação)
  const corre = (args, extra = {}) => emProcessoOuErro(r, args, { ci: { gh, viavel: true, dorme: async () => {}, sondaMs: 0 }, ...extra });
  return { ...r, origem, runs, cancelados, estado, gh, corre, limpa: () => { limpa(); for (const x of clones) rmSync(x, { recursive: true, force: true }); } };
}
// lado-a muda o módulo; lado-b traz um teste novo (no manifesto) com o corpo dado
export const ladoA = (r) => r.ramo('lado-a', () => { r.escreve('web/lib/m.mjs', 'export const versao = 2;\n'); r.escreve('web/lib/m.test.mjs', espera('versao dois', 2)); });
export const ladoB = (r, corpo) => r.ramo('lado-b', () => { r.escreve('web/lib/t2.test.mjs', corpo); r.novoManifesto(CMD('m.test.mjs', 't2.test.mjs')); });

// o log de um job do Actions: cada linha com o prefixo de hora do GitHub
export const ts = (linhas, dia = '2026-12-05') => linhas.map((l) => `${dia}T10:01:02.1234567Z ${l}`).join('\n');
export const passo = (nome, conclusion) => ({ name: nome, conclusion, status: 'completed' });
