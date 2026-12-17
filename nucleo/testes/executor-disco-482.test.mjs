// Oráculo da #482 (virar-checagem). Casos de origem, 01/12:
//  13:19 o E: encheu a meio do merge verificado, o motor morreu com ENOSPC e as unidades seguintes saíram como «unidade inteira» → «REPROVADO, 16 NOVA FALHA»;
//  ~14:00 apagar worktrees esvaziou a cache partilhada do venv (as `.venv` são junctions para ela) mas a marca `.pronto` ficou.
// Tudo com disco e junctions INJETADOS ou em pastas temporárias: nunca a cache real nem o disco real.
// (P04, commit 1: só os critérios 1 e 2 do executor da proc-482-disco-cache.test.mjs do projeto anterior, tal e qual; os do preflight e do limpar-testes vão para o P14a e o P14b)
import './ambiente-executor.mjs'; // #594: disco livre, vagas e ganchos próprios, sempre (mencionar as variáveis no texto não as fixa no processo)
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPTS = fileURLToPath(new URL('..', import.meta.url));
const EXECUTOR = join(SCRIPTS, 'motor', 'executor.mjs');
const dirs = [];
const tmp = (p) => { const d = mkdtempSync(join(tmpdir(), p)); dirs.push(d); return d; };
after(() => { for (const d of dirs) { try { rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch { /* um processo ainda a segura */ } } });

// ---------- critério 2: o executor ----------
const rapida = { nome: 'rapida', tipo: 'comando', grupo: 'frontend', formato: 'codigo', limite_s: 60, comando: ['node', '-e', '0'] };
function repo() {
  const d = tmp('p482-'); const fora = `${d}-fora`; mkdirSync(fora); dirs.push(fora);
  const g = (...a) => { const r = spawnSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8', windowsHide: true }); assert.equal(r.status, 0, r.stderr); };
  g('init', '-q', '-b', 'base');
  mkdirSync(join(d, 'forge'), { recursive: true }); writeFileSync(join(d, 'forge.config.json'), '{"versao":1,"projeto":{"nome":"t"},"perfil_stack":"t"}');
  writeFileSync(join(d, 'forge', 'suites.json'), JSON.stringify({ versao: 1, paralelo: 2, vagas_globais: 2, carga_sensivel: 2, orcamento_s: 100, suites: [rapida] }));
  writeFileSync(join(d, '.gitignore'), '.forge/\n');
  g('add', '.'); g('commit', '-q', '-m', 'base');
  const ex = (env = {}, ...args) => spawnSync('node', [EXECUTOR, '--raiz', d, '--orcamento', '90', ...args], { encoding: 'utf8', timeout: 180000, env: { ...process.env, FORGE_VAGAS_DIR: join(fora, 'vagas'), TEMP: fora, TMP: fora, ...env }, windowsHide: true });
  return { d, ex };
}
const fim = (r) => `${r.stdout}${r.stderr}`;

test('critério 1: o executor recusa com a saída 4 («ambiente») e nem lança o motor quando o disco está abaixo do mínimo', () => {
  const r = repo();
  const a = r.ex({ FORGE_TESTE_DISCO_LIVRE_GB: '1' }, '--todas');
  assert.equal(a.status, 4, fim(a));
  assert.match(fim(a), /AMBIENTE.*disco/i);
  assert.equal(existsSync(join(r.d, '.forge', 'motor')) && readdirSync(join(r.d, '.forge', 'motor')).some((f) => f.endsWith('.json')), false, 'o motor foi lançado com o disco cheio');
});

test('critério 2: um motor que morre por ENOSPC dá «ambiente» (saída 4), nenhuma unidade fica como falha, e libertado o espaço o --continuar acaba verde', () => {
  const r = repo();
  const a = r.ex({ FORGE_TESTE_ENOSPC: '1' }, '--todas');
  assert.equal(a.status, 4, fim(a));
  assert.match(fim(a), /AMBIENTE.*(ENOSPC|disco)/i);
  const pasta = join(r.d, '.forge', 'resultados');
  const res = readdirSync(pasta).filter((n) => n.endsWith('.json')).map((n) => JSON.parse(readFileSync(join(pasta, n), 'utf8')));
  assert.ok(res.every((x) => x.unidades.every((u) => u.estado !== 'fail' && u.estado !== 'erro')), 'uma unidade ficou como falha/erro por causa do disco');
  const b = r.ex({}, '--todas', '--continuar');
  assert.equal(b.status, 0, fim(b));
});

