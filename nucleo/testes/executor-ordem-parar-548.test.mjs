// #548 (A2), executor: `--ordem a,b,c` (as suítes pela ordem pedida; sem a opção a ordem de sempre) e `--parar` (o motor pára, mata só as unidades em curso e NÃO as grava como finais).
// Repositório sintético em pasta temporária; o disco é injetado (FORGE_TESTE_DISCO_LIVRE_GB), nunca o da máquina. Nada espera por um tempo: só por condições (resultado gravado, motor morto).
import './ambiente-executor.mjs'; // #594: disco livre, vagas e ganchos próprios, sempre (mencionar as variáveis no texto não as fixa no processo)
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { executa, planeia } from '../motor/executor.mjs';
import { limpo, registaRaiz } from './apoio/motor-robustez.mjs'; // R11: a limpeza do motor no fim de cada teste que monta um repositório

const dirs = [];
const tmp = (p) => { const d = mkdtempSync(join(tmpdir(), p)); dirs.push(d); return d; };
after(() => { for (const d of dirs) { try { rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch { /* um processo ainda a segura */ } } });
const dorme = (ms) => new Promise((r) => setTimeout(r, ms));
const espera = async (cond, max = 60000) => { for (const t0 = Date.now(); Date.now() - t0 < max; await dorme(200)) { const v = cond(); if (v) return v; } throw new Error('condição nunca se cumpriu'); };

const cmd = (nome, extra = {}) => ({ nome, tipo: 'comando', formato: 'codigo', limite_s: 120, comando: ['node', '-e', nome === 'lenta' ? 'setTimeout(() => {}, +process.env.LENTA_MS || 1)' : '0'], ...extra });

test('#548 planeia: --ordem manda (suítes listadas pela ordem dada, as outras depois pela ordem de sempre); sem --ordem nada muda', () => {
  const m = { suites: [cmd('a', { exclusiva: true }), cmd('b'), cmd('c', { sensivel_ao_tempo: true }), cmd('d')] };
  const nomes = (ordem) => planeia(m, '*', '.', new Map(), ordem).map((u) => u.suite.nome);
  assert.deepEqual(nomes(null), ['a', 'b', 'd', 'c'], 'a ordem de sempre: exclusivas, normais, sensíveis ao tempo');
  assert.deepEqual(nomes(['c', 'd']), ['c', 'd', 'a', 'b'], 'as listadas primeiro, as outras como sempre');
  assert.deepEqual(nomes(['d', 'c', 'b', 'a']), ['d', 'c', 'b', 'a']);
  assert.deepEqual(nomes(['x']), ['a', 'b', 'd', 'c'], 'um nome que não está no plano não muda nada');
});

function repo() {
  const d = registaRaiz(tmp('exec-parar-')), fora = tmp('exec-parar-fora-');
  const g = (...a) => { const r = spawnSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8', windowsHide: true }); assert.equal(r.status, 0, r.stderr); };
  g('init', '-q', '-b', 'base');
  mkdirSync(join(d, 'forge'), { recursive: true }); writeFileSync(join(d, 'forge.config.json'), '{"versao":1,"projeto":{"nome":"t"},"perfil_stack":"t"}');
  writeFileSync(join(d, 'forge', 'suites.json'), JSON.stringify({ versao: 1, paralelo: 1, vagas_globais: 2, carga_sensivel: 1, orcamento_s: 100, suites: [cmd('rapida'), cmd('lenta'), cmd('final')] }));
  writeFileSync(join(d, '.gitignore'), '.forge/\n');
  g('add', '.'); g('commit', '-q', '-m', 'base');
  return { d, fora };
}
const resultado = (d) => {
  const p = join(d, '.forge', 'resultados');
  const f = existsSync(p) ? readdirSync(p).find((n) => n.endsWith('.json')) : null;
  try { return f ? JSON.parse(readFileSync(join(p, f), 'utf8')) : null; } catch { return null; }
};

test('#548 --parar: a unidade em curso (só acaba se for morta) não fica gravada como final; o motor morre; um --continuar corre só o que falta', limpo(async () => {
  const { d, fora } = repo();
  const antes = { ...process.env };
  Object.assign(process.env, { FORGE_VAGAS_DIR: join(fora, 'vagas'), TEMP: fora, TMP: fora, FORGE_TESTE_DISCO_LIVRE_GB: '500', LENTA_MS: '600000' });
  const raiz = ['--raiz', d], linhas = [], saida = (l) => linhas.push(l);
  try {
    // a «rapida» acaba (pass), a «lenta» fica a correr 10 min: só acaba se o motor a matar
    assert.equal(await executa(['--suites', 'rapida,lenta,final', '--ordem', 'rapida,lenta,final', '--orcamento', '1', ...raiz], { saida }), 3);
    await espera(() => resultado(d)?.unidades?.some((u) => u.suite === 'rapida' && u.estado === 'pass'));
    assert.equal(await executa(['--parar', ...raiz], { saida }), 0, linhas.join('\n'));
    const r = resultado(d);
    assert.deepEqual(r.unidades.filter((u) => ['pass', 'fail', 'limite', 'erro'].includes(u.estado)).map((u) => u.suite), ['rapida'], 'só a rápida é final; a lenta morta e a final por lançar não contam');
    assert.equal(r.completo, false, 'uma paragem nunca é um resultado completo');
    assert.ok(!r.unidades.some((u) => u.estado === 'em_curso'), 'nenhuma unidade fica «em curso» num motor morto');
    // retomar: sem a marca de paragem e só com o que falta
    process.env.LENTA_MS = '1';
    assert.equal(await executa(['--suites', 'rapida,lenta,final', '--ordem', 'rapida,lenta,final', '--continuar', '--orcamento', '90', ...raiz], { saida }), 0, linhas.join('\n'));
    assert.deepEqual(resultado(d).unidades.map((u) => `${u.suite}:${u.estado}`).sort(), ['final:pass', 'lenta:pass', 'rapida:pass']);
  } finally { for (const k of Object.keys(process.env)) if (!(k in antes)) delete process.env[k]; Object.assign(process.env, antes); }
}));

test('#548 --parar sem motor vivo não é erro (devolve 0 e não deixa a marca a parar o próximo motor)', limpo(async () => {
  const { d, fora } = repo();
  const antes = { ...process.env };
  Object.assign(process.env, { FORGE_VAGAS_DIR: join(fora, 'vagas'), TEMP: fora, TMP: fora, FORGE_TESTE_DISCO_LIVRE_GB: '500' });
  try {
    assert.equal(await executa(['--parar', '--raiz', d], { saida: () => {} }), 0);
    assert.equal(await executa(['--suites', 'rapida', '--raiz', d, '--orcamento', '90'], { saida: () => {} }), 0, 'a marca de uma paragem antiga não pára um motor novo');
  } finally { for (const k of Object.keys(process.env)) if (!(k in antes)) delete process.env[k]; Object.assign(process.env, antes); }
}));
