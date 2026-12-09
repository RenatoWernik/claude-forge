// P19c-2 (critério 4): o carregador único dos perfis de stack (nucleo/perfis-stack.mjs) e os leitores que o usam, com o perfil_stack em lista
// [{ perfil, pasta, variante }]: um perfil instala-se uma vez e serve várias pastas; os ganchos correm pela ordem da configuração; os formatos juntam-se
// (o mesmo nome declarado de duas formas é erro). Último teste: nenhum ficheiro do núcleo lê o perfil_stack fora do carregador e da lista fechada abaixo.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { lerConfig } from '../config.mjs';
import { entradasDe, ganchoComposto, perfisDoProjeto } from '../perfis-stack.mjs';
import { gerarManifesto } from '../manifesto-gerado.mjs';
import { alvosDoPerfil } from '../motor/cache-deps.mjs';
import { contagensResumo, formatosDoPerfil, lerFormatos } from '../motor/formatos.mjs';
import { lerProjeto } from '../motor/ci-matriz.mjs';
import { preflightDoPerfil } from '../motor/preflight.mjs';
import { ganchoDoPerfil } from '../motor/check-ticket.mjs';
import { lerEntrada } from '../motor/entrada-fila.mjs';
import { configDe, servicosDoCompose } from '../motor/limpar-testes.mjs';
import { locksDaVariante } from '../motor/mv-retoma.mjs';
import { carregaPerfil, lerConfig as configDoPortao } from '../portao/portao.mjs';

const pastas = [];
after(() => { for (const d of pastas) rmSync(d, { recursive: true, force: true }); });
const RESUMO = (n) => ({ tipo: 'resumo', modo: 'ultima', expressoes: [`${n} (?<passados>\\d+)`], verificado: false });

// um projeto com os perfis `a` (na raiz) e `b` (em web e api; com dependências, formatos, ganchos) e `c` (configurado, não instalado)
function projeto({ perfilStack, extraB = {}, extraA = {} } = {}) {
  const r = mkdtempSync(join(tmpdir(), 'perfis-stack-'));
  pastas.push(r);
  const perfil = (nome, extra, ficheiros = {}) => {
    const d = join(r, 'forge', 'perfis', nome);
    mkdirSync(d, { recursive: true });
    writeFileSync(join(d, 'perfil.json'), JSON.stringify({ versao: 1, nome, suites: 'suites.json', mapa: 'mapa-suites.json', ...extra }));
    for (const [f, t] of Object.entries(ficheiros)) writeFileSync(join(d, f), t);
  };
  perfil('a', { formatos: { fa: RESUMO('A') }, preflight: 'pre.mjs', check_ticket: 'ct.mjs', portao: 'regras.mjs', ambiente: { variaveis_sinteticas: ['S_A'] }, ...extraA }, {
    'pre.mjs': 'export const preflight = ({ env }) => ({ problemas: ["pa"], env: { VA: "1" } });',
    'ct.mjs': 'export const locks = (ctx) => [`a:${ctx.perfil.nome}`]; export const ataques = () => ["a/**"];',
    'regras.mjs': 'export const REGRAS = [{ nome: "ra", testa: () => false, msg: "m" }];',
  });
  perfil('b', {
    formatos: { fb: RESUMO('B') }, preflight: 'pre.mjs', check_ticket: 'ct.mjs', portao: 'regras.mjs', instalador_deps: 'inst.mjs', ambiente: { variaveis_sinteticas: ['S_A', 'S_B'], compose: 'c.yml' },
    dependencias: [{ tipo: 'tb', lock: 'b.lock', ligacao: 'deps' }], ...extraB,
  }, {
    'pre.mjs': 'export const preflight = ({ env }) => ({ problemas: [`pb:${env.VA}`], env: { VB: "2" } });',
    'ct.mjs': 'export const locks = (ctx) => [`b:${ctx.perfil.nome}`];',
    'regras.mjs': 'export const REGRAS = [{ nome: "rb", testa: () => false, msg: "m" }];',
    'inst.mjs': '',
  });
  const ps = perfilStack ?? [{ perfil: 'a', pasta: '.', variante: 'a' }, { perfil: 'b', pasta: 'web', variante: 'b' }, { perfil: 'b', pasta: 'api', variante: 'b' }, { perfil: 'c', pasta: 'outra' }];
  writeFileSync(join(r, 'forge.config.json'), JSON.stringify({ versao: 1, projeto: { nome: 'x' }, perfil_stack: ps }));
  return r;
}

test('entradasDe: texto = um perfil na raiz; lista com pasta e variante por omissão', () => {
  assert.deepEqual(entradasDe('go'), [{ perfil: 'go', pasta: '.', variante: null }]);
  assert.deepEqual(entradasDe([{ perfil: 'a', pasta: 'web' }, { perfil: 'b', pasta: '.', variante: 'v' }]), [{ perfil: 'a', pasta: 'web', variante: null }, { perfil: 'b', pasta: '.', variante: 'v' }]);
  assert.deepEqual(entradasDe(undefined), []);
});

test('perfisDoProjeto: um por nome, pela ordem; o mesmo perfil em duas pastas instala-se uma vez; um perfil não instalado fica de fora', () => {
  const r = projeto();
  const p = perfisDoProjeto(r);
  assert.deepEqual(p.map((x) => x.nome), ['a', 'b']);
  assert.deepEqual(p[1].entradas, [{ pasta: 'web', variante: 'b' }, { pasta: 'api', variante: 'b' }]);
  assert.equal(p[1].pasta, join(r, 'forge', 'perfis', 'b'));
});

test('cache-deps: as dependências de cada entrada são relativas à pasta dela, com o instalador do seu perfil', () => {
  const r = projeto();
  const { alvos, instalador } = alvosDoPerfil(r);
  assert.deepEqual(alvos.map((a) => [relative(r, a.lock), relative(r, a.ligacao)]), [[join('web', 'b.lock'), join('web', 'deps')], [join('api', 'b.lock'), join('api', 'deps')]]);
  assert.ok(alvos.every((a) => a.instalador === join(r, 'forge', 'perfis', 'b', 'inst.mjs')));
  assert.equal(instalador, alvos[0].instalador);
});

test('formatos: juntam-se com a pasta do perfil de cada um; o mesmo nome declarado de outra forma em dois perfis é erro', () => {
  const r = projeto();
  const f = lerFormatos(r);
  assert.deepEqual(Object.keys(f.formatos), ['fa', 'fb']);
  assert.equal(f.formatos.fb.dir, join(r, 'forge', 'perfis', 'b'));
  const r2 = projeto({ extraB: { formatos: { fa: RESUMO('A') } } });
  assert.equal(lerFormatos(r2).formatos.fa.dir, join(r2, 'forge', 'perfis', 'a'), 'igual nos dois: fica o do 1.º');
  assert.throws(() => lerFormatos(projeto({ extraB: { formatos: { fa: RESUMO('outro') } } })), /formato fa: declarado de forma diferente nos perfis a e b/);
});

test('ci-matriz: as variáveis sintéticas de todos os perfis, sem repetidas', () => {
  const r = projeto();
  writeFileSync(join(r, 'suites.json'), JSON.stringify({ versao: 1, suites: [] }));
  writeFileSync(join(r, 'forge.config.json'), JSON.stringify({ ...JSON.parse(readFileSync(join(r, 'forge.config.json'), 'utf8')), manifesto: { suites: 'suites.json' } }));
  assert.deepEqual(lerProjeto(r).sinteticas, ['S_A', 'S_B']);
});

test('ganchos: o preflight dos perfis corre pela ordem (o env de um chega ao seguinte) e junta os problemas; um só gancho fica tal e qual', async () => {
  const r = projeto();
  const f = await preflightDoPerfil(r);
  assert.deepEqual(await f({ raiz: r, env: {} }), { problemas: ['pa', 'pb:1'], env: { VA: '1', VB: '2' } });
  const so = await ganchoComposto([{ pasta: join(r, 'forge', 'perfis', 'a'), perfil: { preflight: 'pre.mjs' } }], (p) => p.preflight, 'preflight');
  assert.deepEqual(await so({ env: {} }), { problemas: ['pa'], env: { VA: '1' } });
  assert.equal(await ganchoComposto([], (p) => p.preflight, 'preflight'), null);
});

test('check-ticket: cada passo corre o de cada perfil, com o ctx.perfil dele, e junta as listas', async () => {
  const r = projeto();
  const g = await ganchoDoPerfil(r, lerConfig(r));
  assert.deepEqual(g.modulo.locks({}), ['a:a', 'b:b']);
  assert.deepEqual(g.modulo.ataques({}), ['a/**']);
  assert.equal(g.nomes, 'a, b');
});

test('entrada-fila: a entrada é uma por projeto; dois perfis com entrada_fila é erro com a correção', async () => {
  const r = projeto({ extraA: { entrada_fila: 'e.json' }, extraB: { entrada_fila: 'e.json' } });
  await assert.rejects(lerEntrada(r), /os perfis a e b declaram ambos entrada_fila/);
});

test('cópias autónomas: o limpar-testes e o portão leem a lista (ligações por pasta; as regras de todos os perfis)', async () => {
  const r = projeto();
  const c = configDe(r);
  assert.deepEqual(c.ligacoes, ['web/deps', 'api/deps']);
  assert.equal(c.compose, join(r, 'forge', 'perfis', 'b', 'c.yml'));
  assert.deepEqual((await carregaPerfil(r, configDoPortao(r))).map((x) => x.nome), ['ra', 'rb']);
});

test('manifesto gerado com dois modelos: os campos de topo juntam-se (números ao maior, env de ambos); o mesmo campo diferente é erro; globs numa subpasta são erro', () => {
  const r = mkdtempSync(join(tmpdir(), 'perfis-stack-dois-'));
  pastas.push(r);
  const modelo = (nome, topo, suites = [{ nome: 't', tipo: 'comando', comando: '{comandos.testar}', formato: 'tap' }]) => {
    const dir = join(r, nome);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 's.json'), JSON.stringify({ versao: 1, ...topo, suites }));
    writeFileSync(join(dir, 'm.json'), JSON.stringify({ versao: 2, grupos: {} }));
    return { dir, perfil: { nome, suites: 's.json', mapa: 'm.json', comandos: { [nome]: { testar: 'x' } } } };
  };
  const a = modelo('a', { paralelo: 1, orcamento_s: 100, env: { A: '1' } }), b = modelo('b', { paralelo: 3, env: { B: '2' } });
  const g = gerarManifesto([{ perfil: 'a', pasta: 'pa' }, { perfil: 'b', pasta: 'pb' }], (n) => ({ a, b })[n]);
  assert.deepEqual([g.suites.paralelo, g.suites.orcamento_s, g.suites.env], [3, 100, { A: '1', B: '2' }]);
  const c = modelo('c', { env: { A: 'outro' } });
  assert.throws(() => gerarManifesto([{ perfil: 'a', pasta: 'pa' }, { perfil: 'c', pasta: 'pc' }], (n) => ({ a, c })[n]), /env dos modelos de suítes de dois perfis com valores diferentes/);
  const d = modelo('d', {}, [{ nome: 'u', tipo: 'node-test', ficheiros: ['**/*.test.mjs'] }]);
  assert.throws(() => gerarManifesto([{ perfil: 'd', pasta: 'sub' }], () => d), /suite u \(tipo node-test\) não se gera numa subpasta/);
  assert.equal(gerarManifesto([{ perfil: 'd', pasta: '.' }], () => d).suites.suites[0].ficheiros[0], '**/*.test.mjs', 'na raiz fica como está');
});

test('compose (E5): os de todos os perfis com vários -f; o mesmo serviço em dois é erro com a correção; uma forma que o leitor não lê é erro', () => {
  assert.deepEqual(servicosDoCompose('name: x\nservices:\n  bd:\n    image: a\n    ports:\n      - "1:1"\n  "web-api":\n    image: b\nvolumes:\n  dados:\n'), ['bd', 'web-api']);
  assert.throws(() => servicosDoCompose('services: { bd: { image: a } }\n'), /não consigo ler o bloco services:/);
  assert.throws(() => servicosDoCompose('services:\n\tbd:\n'), /não consigo ler/);
  const r = projeto({ extraA: { ambiente: { compose: 'c.yml' } } });
  writeFileSync(join(r, 'forge', 'perfis', 'a', 'c.yml'), 'services:\n  bd:\n    image: a\n');
  writeFileSync(join(r, 'forge', 'perfis', 'b', 'c.yml'), 'services:\n  cache:\n    image: b\n');
  assert.deepEqual(configDe(r).compose, [join(r, 'forge', 'perfis', 'a', 'c.yml'), join(r, 'forge', 'perfis', 'b', 'c.yml')]);
  writeFileSync(join(r, 'forge', 'perfis', 'b', 'c.yml'), 'services:\n  bd:\n    image: b\n');
  assert.throws(() => configDe(r), /declaram ambos o serviço «bd»\. Correção: dê-lhe outro nome num dos perfis/);
});

test('chave da retoma (E6): os lockfiles da variante de cada entrada (marcadores da variante, também em glob), relativos à raiz', () => {
  const variantes = { detecao: { marcadores: ['m'], variantes: [{ nome: 'v1', marcadores: ['x.lock'] }, { nome: 'v2', marcadores: ['*.lk'] }] } };
  const r = projeto({ extraB: variantes, perfilStack: [{ perfil: 'b', pasta: 'web', variante: 'v1' }, { perfil: 'b', pasta: 'api', variante: 'v2' }] });
  for (const f of ['web/x.lock', 'web/y.lk', 'api/a.lk']) { mkdirSync(join(r, f, '..'), { recursive: true }); writeFileSync(join(r, f), '1'); }
  assert.deepEqual(locksDaVariante(r).sort(), ['api/a.lk', 'web/x.lock']);
});

// Decisão do orquestrador (09/12): o formato `codigo` (só o código de saída, sem contagens) fica para o generico; cada perfil do catálogo declara um
// formato que conta (P25b lê os passados). Exceção aprovada (Q2, 09/12): o jvm/gradle (o `gradle test` simples não imprime contagens; a descrição
// do perfil di-lo). O formato_por_conteudo e a env NODE_OPTIONS do node-ts: Q1, aprovada a 09/12.
const CODIGO_PERMITIDO = new Set(['generico/generico', 'jvm/gradle']);
const CATALOGO = fileURLToPath(new URL('../../perfis/stack/', import.meta.url));
test('catálogo: cada perfil × variante resolve um formato que conta (codigo só no generico e no jvm/gradle) e declarado no perfil', () => {
  const r = mkdtempSync(join(tmpdir(), 'perfis-stack-cat-'));
  pastas.push(r);
  const doCatalogo = (n) => ({ dir: join(CATALOGO, n), perfil: JSON.parse(readFileSync(join(CATALOGO, n, 'perfil.json'), 'utf8')) });
  const vistos = [];
  for (const n of readdirSync(CATALOGO).filter((x) => x !== 'web-python-ts')) {
    const { perfil } = doCatalogo(n);
    for (const v of perfil.detecao?.variantes?.map((x) => x.nome) ?? [perfil.nome]) {
      for (const s of gerarManifesto([{ perfil: n, pasta: '.', variante: v }], doCatalogo, { raiz: r }).suites.suites) {
        vistos.push(`${n}/${v}`);
        if (s.formato === 'codigo') assert.ok(CODIGO_PERMITIDO.has(`${n}/${v}`), `${n}/${v}: suite ${s.nome} em codigo`);
        else if (s.formato !== 'tap') assert.ok(Object.hasOwn(perfil.formatos ?? {}, s.formato), `${n}/${v}: ${s.formato} não declarado`);
      }
    }
  }
  assert.ok(vistos.includes('jvm/maven') && vistos.includes('node-ts/bun'));
  // node-ts: tap (com o repórter TAP do node --test pela env) por omissão; vitest e jest pelo script de testes do package.json; bun pela variante
  const fmt = (variante, pkg) => {
    const d = mkdtempSync(join(tmpdir(), 'perfis-stack-pkg-'));
    pastas.push(d);
    if (pkg) writeFileSync(join(d, 'package.json'), JSON.stringify({ scripts: { test: pkg } }));
    const [s] = gerarManifesto([{ perfil: 'node-ts', pasta: '.', variante }], doCatalogo, { raiz: d }).suites.suites;
    return [s.formato, s.env?.NODE_OPTIONS ?? null];
  };
  assert.deepEqual(fmt('npm', 'node --test'), ['tap', '--test-reporter=tap']);
  assert.deepEqual(fmt('pnpm', 'vitest run'), ['vitest', '--test-reporter=tap']);
  assert.deepEqual(fmt('yarn', 'jest --ci'), ['jest', '--test-reporter=tap']);
  assert.deepEqual(fmt('bun', 'vitest run'), ['bun-test', '--test-reporter=tap']);
  assert.deepEqual(gerarManifesto([{ perfil: 'jvm', pasta: '.', variante: 'maven' }], doCatalogo, { raiz: r }).suites.suites.map((s) => s.formato), ['maven']);
  // os resumos do node-ts leem as linhas de resumo das ferramentas (amostras escritas à mão; verificado: false até à matriz do P25b)
  const f = formatosDoPerfil(doCatalogo('node-ts').perfil);
  const conta = (nome, out) => { const c = contagensResumo(f[nome], out); return [c.pass, c.fail, c.skip]; };
  assert.deepEqual(conta('vitest', ' Test Files  2 passed (2)\n      Tests  1 failed | 3 passed | 1 skipped (5)\n'), [3, 1, 1]);
  assert.deepEqual(conta('vitest', '      Tests  4 passed (4)\n'), [4, 0, 0]);
  assert.deepEqual(conta('jest', 'Test Suites: 1 failed, 1 total\nTests:       1 failed, 1 skipped, 3 passed, 5 total\n'), [3, 1, 1]);
  assert.deepEqual(conta('bun-test', '\n 3 pass\n 1 skip\n 1 fail\nRan 5 tests across 1 file.\n'), [3, 1, 1]);
});

// A lista fechada de quem lê o perfil_stack sem o carregador: o próprio carregador e a validação; as cópias autónomas (só importam de node:: o
// portão, o limpar-testes e a entrega do P20, que normaliza a lista à mão);
// o forge init e o doctor (escrevem e leem o perfil cru, ADR-0020 decisão 6). Qualquer outra leitura num .mjs do núcleo ou do bin/ reprova, salvo
// passada a uma função que normaliza a lista (entradasDe, nomesDe, fasquiasDoProjeto, janelasDoProjeto).
const LEITORES = new Set(['nucleo/perfis-stack.mjs', 'nucleo/config.mjs', 'nucleo/portao/fasquias.mjs', 'nucleo/portao/portao.mjs', 'nucleo/motor/limpar-testes.mjs', 'nucleo/entrega/entrega.mjs', 'bin/forge.mjs']);
test('nenhum ficheiro do núcleo lê o perfil_stack fora do carregador e da lista fechada', () => {
  const raiz = fileURLToPath(new URL('../../', import.meta.url));
  const todos = (d) => readdirSync(join(raiz, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === 'testes' ? [] : todos(`${d}/${e.name}`)) : [`${d}/${e.name}`]));
  const maus = [];
  for (const f of [...todos('nucleo'), ...todos('bin')].filter((x) => /\.(?:mjs|cjs|js)$/.test(x) && !LEITORES.has(x))) {
    readFileSync(join(raiz, f), 'utf8').split(/\r?\n/).forEach((l, i) => {
      const codigo = l.replace(/\/\/.*$/, '');
      // uma chave `perfil_stack:` de um objeto literal escreve, não lê (a configuração mínima de padrões do bin/aterrar.mjs)
      if (/perfil_stack/.test(codigo.replace(/\b(?:entradasDe|nomesDe|fasquiasDoProjeto|janelasDoProjeto)\([^()]*perfil_stack\)/g, '').replace(/\bperfil_stack\s*:/g, ''))) maus.push(`${f}:${i + 1}`);
    });
  }
  assert.deepEqual(maus, []);
});
