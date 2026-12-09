// O esquema do perfil de stack (ADR-0004).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ErroConfig, validarPerfilBase, validarPerfilStack, variantesDoPerfil } from '../config.mjs';

const MINIMO = { versao: 1, nome: 'teste', suites: 'suites.json', mapa: 'mapa-suites.json' };

test('um perfil mínimo valida', () => {
  assert.doesNotThrow(() => validarPerfilStack(structuredClone(MINIMO)));
});

test('um perfil completo valida', () => {
  assert.doesNotThrow(() =>
    validarPerfilStack({
      ...MINIMO,
      descricao: 'perfil de teste',
      ambiente: { compose: 'compose.yml', servico: 'banco-teste', variaveis_sinteticas: ['SENHA_TESTE'] },
      preflight: 'preflight.mjs',
      portao: 'portao.mjs',
      entrada_fila: 'entrada-fila.json',
      check_ticket: 'check-ticket.mjs',
      e2e: { servidor: 'e2e-servidor.mjs', comando: 'npx playwright test' },
      entrega: { workflow: 'entrega.yml', variavel_ativacao: 'ENTREGA_ATIVA' },
    }),
  );
});

test('sem suites é recusado, com a correção', () => {
  const { suites, ...sem } = MINIMO;
  assert.throws(() => validarPerfilStack(sem), (e) => e instanceof ErroConfig && /perfil\.json: suites: em falta\. Correção: o manifesto modelo/.test(e.message));
});

test('caminhos absolutos ou para fora da pasta do perfil, campos desconhecidos e variáveis mal escritas são recusados', () => {
  for (const [extra, campo] of [
    [{ suites: '/abs/suites.json' }, 'suites'],
    [{ mapa: '../outro/mapa.json' }, 'mapa'],
    [{ comandoz: {} }, 'comandoz'], // P19c: `comandos` passou a campo conhecido (ADR-0020); o caso continua a ser «campo desconhecido»
    [{ ambiente: { variaveis_sinteticas: ['senha'] } }, 'ambiente.variaveis_sinteticas[0]'],
    [{ entrega: { variavel_ativacao: 'ativa' } }, 'entrega.variavel_ativacao'],
  ]) {
    assert.throws(() => validarPerfilStack({ ...MINIMO, ...extra }), new RegExp(`perfil\\.json: ${campo.replace(/[.[\]]/g, '\\$&')}: `), campo);
  }
});

// --- P19c (ADR-0020, decisão 2): os campos novos, os comandos por variante, os marcadores e o catálogo ---
const DETECAO = { marcadores: ['m.txt'], variantes: [{ nome: 'a', marcadores: ['a.lock'] }, { nome: 'b', contem: [{ ficheiro: 'm.txt', expressao: 'b' }] }], ignorar: ['deps'] };

test('P19c: os campos novos validam (detecao, comandos por variante em texto, lista, posix/windows e null, env, ferramentas, ci_preparacoes, entrega.imagem)', () => {
  assert.doesNotThrow(() => validarPerfilStack({
    ...MINIMO, detecao: DETECAO,
    comandos: { a: { instalar: 'x i', testar: ['x', 't'], lint: { posix: 'l', windows: ['l.cmd'] }, build: null }, b: { testar: null } },
    env: { CI: '1' }, ferramentas: ['git'], ci_preparacoes: ['echo ok'], entrega: { imagem: { dockerfile: 'Dockerfile', contexto: '.' } },
  }));
});

test('P19c: comandos e env mal formados são recusados, com o campo', () => {
  for (const [extra, re] of [
    [{ comandos: { c: { testar: 't' } } }, /comandos\.c: não é uma variante do perfil\. Correção: use uma de a, b/],
    [{ comandos: { a: { correr: 't' } } }, /comandos\.a\.correr: não é um comando conhecido/],
    [{ comandos: { a: { testar: '' } } }, /comandos\.a\.testar: devia ser texto/],
    [{ comandos: { a: { testar: { mac: 't' } } } }, /comandos\.a\.testar: devia ser texto/],
    [{ comandos: { a: ['t'] } }, /comandos\.a: devia ser um objeto/],
    [{ env: { CI: 1 } }, /env\.CI: devia ser texto/],
    [{ detecao: { marcadores: 'm.txt' } }, /detecao\.marcadores: devia ser array/],
    [{ detecao: { ignorar: ['a/b'] } }, /detecao\.ignorar\[0\]: não segue o padrão/],
    [{ entrega: { imagem: {} } }, /entrega\.imagem\.dockerfile: em falta/],
  ]) {
    assert.throws(() => validarPerfilStack({ ...MINIMO, detecao: DETECAO, ...extra }), (e) => e instanceof ErroConfig && re.test(e.message), String(re));
  }
  // sem variantes, a única variante é o nome do perfil
  assert.doesNotThrow(() => validarPerfilStack({ ...MINIMO, comandos: { teste: { testar: 't' } } }));
  assert.throws(() => validarPerfilStack({ ...MINIMO, comandos: { outro: { testar: 't' } } }), /comandos\.outro: não é uma variante do perfil\. Correção: use uma de teste/);
});

function perfilEmPasta(perfil, suites, mapa = { versao: 2, grupos: { raiz: { raiz: '.' } } }) {
  const d = mkdtempSync(join(tmpdir(), 'forge-perfil-base-'));
  writeFileSync(join(d, 'perfil.json'), JSON.stringify({ ...MINIMO, ...perfil }));
  if (suites !== undefined) writeFileSync(join(d, 'suites.json'), typeof suites === 'string' ? suites : JSON.stringify(suites));
  writeFileSync(join(d, 'mapa-suites.json'), JSON.stringify(mapa));
  return d;
}

test('P19c: validarPerfilBase recusa um marcador {…} desconhecido num comando, um {comandos.x} sem o comando numa variante, o suites.json em falta e um formato que não compila', () => {
  const casos = [
    [{ comandos: { teste: { testar: 't' } } }, { versao: 1, suites: [{ comando: '{comandos.testar} -v ${HOME}' }] }, null],
    [{ comandos: { teste: { testar: 't' } } }, { versao: 1, suites: [{ comando: '{comandos.correr}' }] }, /marcador \{comandos\.correr\} desconhecido/],
    [{ comandos: { teste: { testar: 't' } } }, { versao: 1, suites: [{ comando: '{variante}' }] }, /marcador \{variante\} desconhecido/],
    [{ detecao: DETECAO, comandos: { a: { testar: 't' }, b: {} } }, { versao: 1, suites: [{ comando: '{comandos.testar}' }] }, /\{comandos\.testar\} sem comandos\.b\.testar no perfil/],
    [{ comandos: { teste: { testar: null } } }, { versao: 1, suites: [{ comando: '{comandos.testar}' }] }, null],
    [{}, undefined, /suites\.json: em falta/],
    [{}, '{ nao json', /suites\.json: não é JSON/],
    [{ formatos: { r: { tipo: 'resumo', modo: 'nenhum', expressoes: ['(?<passados>\\d+)'] } } }, { versao: 1, suites: [] }, /formatos\.r: /],
  ];
  for (const [perfil, suites, re] of casos) {
    const d = perfilEmPasta(perfil, suites);
    try {
      if (re) assert.throws(() => validarPerfilBase(d), (e) => e instanceof ErroConfig && re.test(e.message), String(re));
      else assert.equal(validarPerfilBase(d).nome, 'teste');
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }
});

// critério 2: os 11 perfis do catálogo, só dados (nenhum módulo), e verificado: true só nos formatos com as saídas reais da matriz (P25b)
const CATALOGO = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'perfis', 'stack');
const BASE =['node-ts', 'python', 'go', 'rust', 'jvm', 'dotnet', 'ruby', 'php', 'dart', 'elixir', 'generico'];

// P25b (critério 4): a expectativa «todos os formatos verificado: false» passa a «verificado: true só com as saídas reais da matriz versionadas no perfil»
// (o conteúdo das saídas prova-o o nucleo/testes/formatos-saidas.test.mjs).
test('P19c critério 2: os 11 perfis base do catálogo validam, só com dados, e um formato só está verificado: true com as saídas reais da matriz', () => {
  for (const nome of BASE) {
    const d = join(CATALOGO, nome);
    const p = validarPerfilBase(d);
    assert.equal(p.nome, nome);
    const modulos = readdirSync(d, { recursive: true }).map(String).filter((f) => /\.(?:mjs|cjs|js)$/i.test(f));
    assert.deepEqual(modulos, [], `${nome}: um perfil base é só dados`);
    const saidas = existsSync(join(d, 'saidas', 'contagens.json')) ? Object.values(JSON.parse(readFileSync(join(d, 'saidas', 'contagens.json'), 'utf8'))) : [];
    for (const [f, def] of Object.entries(p.formatos ?? {})) assert.equal(def.verificado, saidas.some((s) => s.formato === f), `${nome}: formato ${f}: verificado tem de ser true exatamente quando a matriz versionou a saída real dele`);
    if (nome === 'generico') assert.equal(p.detecao, undefined, 'o generico é o que sobra: sem marcadores');
    else assert.ok(p.detecao?.marcadores?.length || p.detecao?.todos?.length, `${nome}: sem marcadores, o detetor nunca o propõe`);
    assert.ok(variantesDoPerfil(p).every((v) => p.comandos?.[v] && 'testar' in p.comandos[v]), `${nome}: cada variante declara o testar`);
  }
});

test('o perfil de teste (com os dados de janelas, #6) valida; uma linguagem de janelas sem a prova da opção é recusada', async () => {
  const { PERFIL_DE_TESTE } = await import('./apoio/perfil-de-teste.mjs');
  assert.doesNotThrow(() => validarPerfilStack(structuredClone(PERFIL_DE_TESTE)));
  const { escondida, ...sem } = PERFIL_DE_TESTE.janelas.linguagens[0];
  assert.throws(() => validarPerfilStack({ ...MINIMO, janelas: { linguagens: [sem] } }), (e) => e instanceof ErroConfig && /escondida/.test(e.message));
});
