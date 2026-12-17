// INFRA-01 Ronda −1 (crítico): o corredor pytest falso do C4 (está no lugar de `pytest-bloco.mjs` + pytest). Não é um teste.
//   node critico-infra-01-r0-pytest-falso.mjs [opções do pytest...]
// Plano em $FAKE_PYTEST_PLANO (JSON): uma lista de passos, um por chamada (o último repete-se): { falham: [nodeid], passam: N, erro } ou { texto, rc }.
// Regista cada chamada em <plano>.chamadas.jsonl. Como o pytest real: com `-p no:cacheprovider` a opção --lf não existe (saída 4).
// T6 (regra única dos intermitentes; achado A2 da revisão de 13/12): o plano também pode ser um OBJETO { testes: [nodeid], bloco: [passo], isolado: [passo] },
// para dizer o que a lista não sabe dizer: «falha quando o bloco corre inteiro e passa quando corre só ele». A chamada é ISOLADA quando traz node ids
// (`ficheiro::teste`) e é o BLOCO quando não traz; cada modo tem os seus passos, contados só pelas chamadas desse modo (o último repete-se; sem `isolado`,
// os pedidos passam). No bloco correm sempre os mesmos `testes`, pela mesma ordem (a mesma sequência): os de `falham` falham e os outros passam, e o JUnit
// tem um testcase por cada um. Na isolada correm só os node ids pedidos que existem em `testes`. A forma em lista fica como estava.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const planoF = process.env.FAKE_PYTEST_PLANO;
const plano = JSON.parse(readFileSync(planoF, 'utf8'));
const reg = `${planoF}.chamadas.jsonl`;
const anteriores = existsSync(reg) ? readFileSync(reg, 'utf8').split('\n').filter(Boolean) : [];
const n = anteriores.length;
const args = process.argv.slice(2);
appendFileSync(reg, `${JSON.stringify({ args, cwd: process.cwd() })}\n`);
const semCache = args.some((a, i) => a === '-pno:cacheprovider' || (a === '-p' && args[i + 1] === 'no:cacheprovider'));
if ((args.includes('--lf') || args.includes('--last-failed')) && semCache) {
  process.stderr.write('ERROR: usage: python -m pytest [options] [file_or_dir] [file_or_dir] [...]\npytest: error: unrecognized arguments: --lf\n');
  process.exit(4);
}
const porModo = !Array.isArray(plano);
const temIds = (a) => a.some((x) => x.includes('::'));
const isolada = temIds(args);
let passo;
if (porModo) {
  if (!Array.isArray(plano.testes) || !Array.isArray(plano.bloco) || !plano.bloco.length) { process.stderr.write('pytest falso: o plano em objeto precisa de `testes` e de `bloco` (pelo menos um passo)\n'); process.exit(2); }
  const passos = isolada ? plano.isolado ?? [{}] : plano.bloco;
  const doModo = anteriores.filter((l) => temIds(JSON.parse(l).args) === isolada).length;
  passo = passos[Math.min(doModo, passos.length - 1)];
} else passo = plano[Math.min(n, plano.length - 1)];
if (passo.texto !== undefined) { process.stdout.write(passo.texto); process.exit(passo.rc ?? 1); }
const erro = passo.erro ?? 'AssertionError: assert 1 == 2';
// `casos`: os testes que correram, pela ordem em que correram, cada um com o seu resultado
let casos;
if (porModo) {
  const correm = isolada ? args.filter((a) => a.includes('::') && plano.testes.includes(a)) : plano.testes;
  casos = correm.map((id) => ({ id, falhou: (passo.falham ?? []).includes(id) }));
} else {
  const falhamL = passo.falham ?? [], passamL = passo.passam ?? 0;
  // os que passaram: primeiro os node ids pedidos (uma repetição por node id) que não falham, depois testes «ok» até passam; como o pytest, o JUnit
  // tem um testcase por teste que correu
  const pedidos = args.filter((a) => a.includes('::') && !falhamL.includes(a));
  const passados = [...pedidos.slice(0, passamL), ...Array.from({ length: Math.max(0, passamL - pedidos.length) }, (_, i) => `tests/test_ok.py::test_ok_${i}`)];
  casos = [...falhamL.map((id) => ({ id, falhou: true })), ...passados.map((id) => ({ id, falhou: false }))];
}
const falham = casos.filter((c) => c.falhou).map((c) => c.id), passam = casos.length - falham.length;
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
const jx = args.find((a) => a.startsWith('--junitxml='))?.slice(11);
if (jx) {
  const xml = resolve(process.cwd(), jx);
  mkdirSync(dirname(xml), { recursive: true });
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  const xmlDe = ({ id, falhou }) => {
    const [fi, ...r] = id.split('::'), cabeca = `<testcase classname="${fi.replace(/\.py$/, '').replaceAll('/', '.')}" name="${esc(r.join('::'))}" time="0.01"`;
    return falhou ? `${cabeca}><failure message="${esc(erro)}">${esc(erro)}</failure></testcase>` : `${cabeca} />`;
  };
  writeFileSync(xml, `<?xml version="1.0" encoding="utf-8"?><testsuites><testsuite name="pytest" errors="0" failures="${falham.length}" skipped="0" tests="${casos.length}" time="0.42">${casos.map(xmlDe).join('')}</testsuite></testsuites>`);
}
process.stdout.write(out);
process.exit(falham.length ? 1 : passam ? 0 : 5);
