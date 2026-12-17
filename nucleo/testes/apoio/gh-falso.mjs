// Apoio dos testes do flaky (P06; o essencial do critico-infra-01-r0-comum.mjs do projeto anterior, sem o específico do projeto anterior e a correr em Windows, macOS e
// Linux): o `gh` falso (uma cópia do node chamada gh, com apoio/gh-falso.cjs pré-carregado: regista cada chamada e responde com as issues do
// config.json, sem rede), a leitura das chamadas (criações, reaberturas, atualizações) e o relatório JSON do Playwright.
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pasta } from './executor-real.mjs';

export { tituloDaIssue as TITULO_ISSUE } from '../../motor/flaky-issues.mjs';
export const FLAKY = fileURLToPath(new URL('../../../perfis/stack/web-python-ts/flaky.mjs', import.meta.url)); // P19a: gancho do perfil
const PRE = fileURLToPath(new URL('./gh-falso.cjs', import.meta.url));

// Segredos em vários formatos (montados aqui para nenhum verificador de segredos os ver no ficheiro): nenhum pode ir parar a uma issue.
export const SEGREDOS = [
  'FAKETOKEN_' + 'x9Q2mL7vB4',
  'gh' + 'p_' + 'R7kq2LmN8vX3pT6wY1zA4bC9dE5fG0hJ2kLm',
  'github' + '_pat_' + '11ABCDEFG0' + 'a'.repeat(22) + '_' + 'Z'.repeat(59),
  'sk-' + 'ant-api03-' + 'q'.repeat(24) + '-' + 'W'.repeat(24),
  'EA' + 'AG' + 'm0PX4ZCpsBAJZBZC' + 'Zx1y2z3w4v5u6t7s8',
  'AI' + 'za' + 'SyD3fG5hJ7kL9zX1cV3bN5mQ7wE9rT1yU3',
];

export const lerJsonl = (f) => (existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);

// a pasta com o executável `gh` (uma cópia do node da versão corrente), partilhada pelos testes da corrida
function binGh() {
  const dir = join(pasta('gh-bin'), '..', `gh-bin-${process.version}`);
  const exe = join(dir, process.platform === 'win32' ? 'gh.exe' : 'gh');
  mkdirSync(dir, { recursive: true });
  if (!existsSync(exe)) {
    const t = `${exe}.${process.pid}.tmp`;
    copyFileSync(process.execPath, t);
    try {
      renameSync(t, exe);
    } catch {
      rmSync(t, { force: true });
    }
  }
  return dir;
}

export function ghFalso({ existentes = [], falhar = null } = {}) {
  const estado = pasta('gh');
  writeFileSync(join(estado, 'config.json'), JSON.stringify({ existentes, falhar }));
  writeFileSync(join(estado, 'chamadas.jsonl'), '');
  return { estado, bin: binGh(), chamadas: () => lerJsonl(join(estado, 'chamadas.jsonl')) };
}

// o ambiente de um filho que chama o `gh`: o falso primeiro no PATH (o verdadeiro nunca é alcançado), sem tokens, sem configuração do gh real
export function ambienteComGh(gh, extra = {}) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(GH_|GITHUB_)/i.test(k) || /^(NODE_OPTIONS|NODE_TEST_CONTEXT|FORGE_RESPONSAVEL)$|^(FORGE_|PLAYWRIGHT_|E2E_|FAKE_)/i.test(k)) continue;
    env[k] = v;
  }
  const chave = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
  env[chave] = [gh?.bin, env[chave]].filter(Boolean).join(delimiter);
  env.GH_CONFIG_DIR = pasta('gh-config-vazia');
  env.GH_PROMPT_DISABLED = '1';
  env.GH_NO_UPDATE_NOTIFIER = '1';
  env.FORGE_TESTE_DISCO_LIVRE_GB = '500';
  env.FORGE_VAGAS_DIR = pasta('vagas');
  if (gh) {
    env.NODE_OPTIONS = `--require "${PRE.replaceAll('\\', '/')}"`;
    env.FAKE_GH_ESTADO = gh.estado;
  }
  return { ...env, ...extra };
}

const valores = (args, ...nomes) => {
  const r = [];
  for (let i = 0; i < args.length; i++) for (const n of nomes) {
    if (args[i] === n && i + 1 < args.length) r.push(args[i + 1]);
    else if (n.startsWith('--') && args[i].startsWith(`${n}=`)) r.push(args[i].slice(n.length + 1));
  }
  return r;
};
const camposApi = (c) => {
  const o = {};
  for (const kv of valores(c.args, '-f', '-F', '--field', '--raw-field')) { const i = kv.indexOf('='); const k = kv.slice(0, i), v = kv.slice(i + 1); (o[k] ??= []).push(v); }
  if (c.entrada) { try { for (const [k, v] of Object.entries(JSON.parse(c.entrada))) o[k] = Array.isArray(v) ? v : [typeof v === 'string' ? v : JSON.stringify(v)]; } catch { /* não é JSON */ } }
  return o;
};
const alvoApi = (args) => args.slice(1).find((a) => !a.startsWith('-') && a.includes('/') && !a.includes('=')) ?? '';
const metodoApi = (c) => (valores(c.args, '-X', '--method')[0] ?? (Object.keys(camposApi(c)).length ? 'POST' : 'GET')).toUpperCase();

// as issues que o script mandou criar: { titulo, corpo, labels }
export function criacoes(gh) {
  const r = [];
  for (const c of gh.chamadas()) {
    const a = c.args;
    if (a[0] === 'issue' && a[1] === 'create') {
      r.push({ titulo: valores(a, '--title', '-t')[0] ?? '', corpo: valores(a, '--body', '-b')[0] ?? c.corpoFicheiro ?? '',
        labels: valores(a, '--label', '-l').flatMap((s) => s.split(',')).map((s) => s.trim()) });
    } else if (a[0] === 'api' && metodoApi(c) === 'POST' && /issues$/.test(alvoApi(a))) {
      const o = camposApi(c);
      r.push({ titulo: o.title?.[0] ?? '', corpo: o.body?.[0] ?? '', labels: [...(o['labels[]'] ?? []), ...(o.labels ?? [])].flatMap((s) => String(s).replace(/[[\]"]/g, '').split(',')).map((s) => s.trim()) });
    }
  }
  return r;
}
// as issues que o script reabriu (gh issue reopen N, ou PATCH /issues/N com state=open)
export function reaberturas(gh) {
  const r = [];
  for (const c of gh.chamadas()) {
    const a = c.args;
    if (a[0] === 'issue' && a[1] === 'reopen') r.push(String(a[2]).replace(/^#/, '').replace(/.*\/issues\//, ''));
    else if (a[0] === 'issue' && a[1] === 'edit' && valores(a, '--state').includes('open')) r.push(String(a[2]));
    else if (a[0] === 'api' && metodoApi(c) === 'PATCH' && camposApi(c).state?.includes('open')) { const m = /issues\/(\d+)$/.exec(alvoApi(a)); if (m) r.push(m[1]); }
  }
  return r;
}
// as issues existentes que o script atualizou (comentário, edição ou reabertura): { numero, corpo }
export function atualizacoes(gh) {
  const r = [];
  for (const c of gh.chamadas()) {
    const a = c.args;
    if (a[0] === 'issue' && ['comment', 'edit', 'reopen'].includes(a[1])) {
      const corpo = a[1] === 'reopen' ? valores(a, '--comment', '-c')[0] : valores(a, '--body', '-b')[0] ?? c.corpoFicheiro;
      r.push({ numero: String(a[2]).replace(/^#/, '').replace(/.*\/issues\//, ''), corpo: corpo ?? '' });
    } else if (a[0] === 'api' && ['POST', 'PATCH'].includes(metodoApi(c))) {
      const m = /issues\/(\d+)(\/comments)?$/.exec(alvoApi(a));
      if (m) r.push({ numero: m[1], corpo: camposApi(c).body?.[0] ?? '' });
    }
  }
  return r;
}

// --- relatório JSON do Playwright (formato do reporter `json` da 1.64) -------------------------------------------------------------
// teste: { ficheiro, describe: ['Bloco', 'Sub'], titulo, tentativas: ['failed','passed'], esperado = 'passed', projeto = 'desktop', erro, stdout }
export function relatorioPlaywright(testes) {
  const ficheiros = new Map();
  const stats = { expected: 0, unexpected: 0, flaky: 0, skipped: 0 };
  let id = 0;
  for (const t of testes) {
    const esperado = t.esperado ?? 'passed';
    const results = t.tentativas.map((s, retry) => {
      const falhou = !['passed', 'skipped'].includes(s);
      const erro = { message: t.erro ?? `Error: ${t.titulo} falhou`, stack: `${t.erro ?? 'Error'}\n    at ${t.ficheiro}:12:7` };
      return { workerIndex: retry, parallelIndex: 0, status: s, duration: 150, errors: falhou ? [erro] : [], ...(falhou ? { error: erro } : {}),
        stdout: t.stdout ? [{ text: t.stdout }] : [], stderr: [], retry, startTime: '2026-11-12T10:00:00.000Z', attachments: [] };
    });
    const ultimo = t.tentativas.at(-1);
    const status = t.tentativas.every((s) => s === 'skipped') ? 'skipped'
      : ultimo === esperado ? (t.tentativas.slice(0, -1).some((s) => s !== esperado) ? 'flaky' : 'expected') : 'unexpected';
    stats[status]++;
    const projeto = t.projeto ?? 'desktop';
    const teste = { timeout: 30000, annotations: [], expectedStatus: esperado, projectId: projeto, projectName: projeto, results, status };
    if (!ficheiros.has(t.ficheiro)) ficheiros.set(t.ficheiro, { title: t.ficheiro, file: t.ficheiro, line: 0, column: 0, specs: [], suites: [] });
    let suite = ficheiros.get(t.ficheiro);
    for (const d of t.describe ?? []) {
      let filho = suite.suites.find((s) => s.title === d);
      if (!filho) { filho = { title: d, file: t.ficheiro, line: 2, column: 1, specs: [], suites: [] }; suite.suites.push(filho); }
      suite = filho;
    }
    const specs = suite.specs;
    let spec = specs.find((s) => s.title === t.titulo);
    if (!spec) { spec = { title: t.titulo, ok: true, tags: [], tests: [], id: `id${++id}`, file: t.ficheiro, line: 10 + id, column: 5 }; specs.push(spec); }
    spec.tests.push(teste);
    spec.ok = spec.tests.every((x) => x.status !== 'unexpected');
  }
  return {
    config: { configFile: 'playwright.config.ts', rootDir: 'e2e', version: '1.64.1', workers: 1, projects: [{ id: 'desktop', name: 'desktop', retries: 2 }, { id: 'mobile', name: 'mobile', retries: 2 }] },
    suites: [...ficheiros.values()],
    errors: [],
    stats: { startTime: '2026-11-12T10:00:00.000Z', duration: 4000, ...stats },
  };
}
