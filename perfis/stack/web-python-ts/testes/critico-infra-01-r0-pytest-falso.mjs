// INFRA-01 Ronda −1 (crítico): o corredor pytest falso do C4 (está no lugar de `pytest-bloco.mjs` + pytest). Não é um teste.
//   node critico-infra-01-r0-pytest-falso.mjs [opções do pytest...]
// Plano em $FAKE_PYTEST_PLANO (JSON): uma lista de passos, um por chamada (o último repete-se): { falham: [nodeid], passam: N, erro } ou { texto, rc }.
// Regista cada chamada em <plano>.chamadas.jsonl. Como o pytest real: com `-p no:cacheprovider` a opção --lf não existe (saída 4).
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const planoF = process.env.FAKE_PYTEST_PLANO;
const plano = JSON.parse(readFileSync(planoF, 'utf8'));
const reg = `${planoF}.chamadas.jsonl`;
const n = existsSync(reg) ? readFileSync(reg, 'utf8').split('\n').filter(Boolean).length : 0;
const args = process.argv.slice(2);
appendFileSync(reg, `${JSON.stringify({ args, cwd: process.cwd() })}\n`);
const semCache = args.some((a, i) => a === '-pno:cacheprovider' || (a === '-p' && args[i + 1] === 'no:cacheprovider'));
if ((args.includes('--lf') || args.includes('--last-failed')) && semCache) {
  process.stderr.write('ERROR: usage: python -m pytest [options] [file_or_dir] [file_or_dir] [...]\npytest: error: unrecognized arguments: --lf\n');
  process.exit(4);
}
const passo = plano[Math.min(n, plano.length - 1)];
if (passo.texto !== undefined) { process.stdout.write(passo.texto); process.exit(passo.rc ?? 1); }
const falham = passo.falham ?? [], passam = passo.passam ?? 0, erro = passo.erro ?? 'AssertionError: assert 1 == 2';
let out = `${'.'.repeat(passam)}${'F'.repeat(falham.length)}  [100%]\n`;
if (falham.length) {
  out += '================================== FAILURES ===================================\n';
  for (const f of falham) {
    const [ficheiro, ...resto] = f.split('::');
    out += `_____ ${resto.join('.')} _____\n${ficheiro}:10: in ${resto.at(-1)}\n    assert valor == esperado\nE   ${erro}\n`;
  }
  out += '=========================== short test summary info ===========================\n';
  for (const f of falham) out += `FAILED ${f} - ${erro.split('\n')[0]}\n`;
}
const partes = [falham.length && `${falham.length} failed`, passam && `${passam} passed`].filter(Boolean);
out += partes.length ? `${partes.join(', ')} in 0.42s\n` : 'no tests ran in 0.01s\n';
// os que passaram: primeiro os node ids pedidos (uma repetição por node id) que não falham, depois testes «ok» até passam; como o pytest, o JUnit
// tem um testcase por teste que correu
const pedidos = args.filter((a) => a.includes('::') && !falham.includes(a));
const passados = [...pedidos.slice(0, passam), ...Array.from({ length: Math.max(0, passam - pedidos.length) }, (_, i) => `tests/test_ok.py::test_ok_${i}`)];
const jx = args.find((a) => a.startsWith('--junitxml='))?.slice(11);
if (jx) {
  const xml = resolve(process.cwd(), jx);
  mkdirSync(dirname(xml), { recursive: true });
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  const casos = [
    ...falham.map((f) => { const [fi, ...r] = f.split('::'); return `<testcase classname="${fi.replace(/\.py$/, '').replaceAll('/', '.')}" name="${esc(r.join('::'))}" time="0.01"><failure message="${esc(erro)}">${esc(erro)}</failure></testcase>`; }),
    ...passados.map((id) => { const [fi, ...r] = id.split('::'); return `<testcase classname="${fi.replace(/\.py$/, '').replaceAll('/', '.')}" name="${esc(r.join('::'))}" time="0.01" />`; }),
  ];
  writeFileSync(xml, `<?xml version="1.0" encoding="utf-8"?><testsuites><testsuite name="pytest" errors="0" failures="${falham.length}" skipped="0" tests="${casos.length}" time="0.42">${casos.join('')}</testsuite></testsuites>`);
}
process.stdout.write(out);
process.exit(falham.length ? 1 : passam ? 0 : 5);