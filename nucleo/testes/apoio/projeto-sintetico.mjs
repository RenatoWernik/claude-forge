// Projeto sintético para os testes das afetadas (P05): substitui a árvore real do projeto anterior como oráculo. Escreve, numa pasta temporária,
// um projeto com o layout de um projeto instalado (forge.config.json, forge/suites.json, forge/mapa-suites.json) e o perfil
// web-python-ts: backend/ (blocos do pytest), frontend/ (app, e2e com shards, unitários em lib/), specs/, docs/, GLOSSARY.md.
// Também gera árvores de testes Python ALEATÓRIAS (semente fixa) com o grafo de imports conhecido pelo gerador: é o oráculo
// independente da propriedade «as suítes escolhidas contêm os blocos de todos os dependentes transitivos».
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SELETOR_WEB = fileURLToPath(new URL('../../../perfis/stack/web-python-ts/seletor.mjs', import.meta.url));
export const BLOCOS = ['a', 'b', 'c', 'd'];
export const SHARDS = ['e2e-1', 'e2e-2', 'e2e-3'];

const bloco = (l) => ({
  nome: `backend-${l}`,
  grupo: 'backend',
  formato: 'pytest',
  comando: ['node', 'forge/perfil/pytest-bloco.mjs', `tests/test_${l}*.py`, `tests/sub/test_${l}*.py`, '--tb=short'],
});
export const MANIFESTO = {
  versao: 1,
  suites: [
    ...BLOCOS.map(bloco),
    { nome: 'eslint', grupo: 'frontend', comando: 'npm --prefix frontend run lint' },
    { nome: 'tsc', grupo: 'frontend', comando: 'npm --prefix frontend run typecheck' },
    { nome: 'test-unit', grupo: 'frontend', comando: 'npm --prefix frontend run test:unit' },
    ...SHARDS.map((n, i) => ({ nome: n, grupo: 'frontend', comando: `npx playwright test --shard=${i + 1}/${SHARDS.length}` })),
    { nome: 'scripts', comando: ['node', '--test'] },
  ],
};

export const mapa = ({ seletor = SELETOR_WEB, catalogos = CATALOGOS, ...resto } = {}) => ({
  versao: 2,
  sempre: {},
  grupos: { backend: { raiz: 'backend', infra_e2e: ['tests/e2e_*.py', 'tests/oauth_falso.py'] }, frontend: { raiz: 'frontend' } },
  neutros: ['forge', 'docs/capturas'],
  documentos: { pastas: ['specs', 'docs'], ficheiros: ['GLOSSARY.md'] },
  catalogos,
  ...(seletor ? { seletor } : {}),
  ...resto,
});

export const CATALOGOS = [
  { ficheiros: ['backend/app/catalogo.py'], leitores: ['backend/tests/test_c2.py', 'frontend/lib/equipa.test.mjs', 'frontend/e2e/equipa.spec.ts'] },
  { ficheiros: ['frontend/lib/rotas.ts'], leitores: ['backend/tests/test_d1.py'] },
  { ficheiros: ['forge/suites.json'], leitores: ['backend/tests/test_d2_manifesto.py'] },
];

// A árvore fixa: cada classe de caso tem pelo menos um ficheiro aqui (ver afetadas-corpus.json).
export const FIXA = {
  // blocos com dependentes entre blocos: test_a1 é importado por test_b1 e test_c1; test_a2 por apoio_x (módulo auxiliar), que test_d3 importa
  'backend/tests/__init__.py': '',
  'backend/tests/test_a1.py': 'def caso(): return 1\n',
  'backend/tests/test_a2.py': 'X = 2\n',
  'backend/tests/test_a3_spec.py': 'SPEC = RAIZ / "specs" / "026-x" / "spec.md"\n',
  'backend/tests/test_b1.py': 'from tests.test_a1 import caso\n',
  'backend/tests/test_b2_varre.py': 'subprocess.run(["git", "ls-files", "specs"])\n',
  'backend/tests/test_c1.py': 'from .test_a1 import caso\n',
  'backend/tests/test_c2.py': 'from app.catalogo import AMBITOS\n',
  'backend/tests/test_c3_usa_ajuda.py': 'from tests.ajuda_corpus import CASOS\n',
  'backend/tests/test_d1.py': 'ROTAS = ler("frontend/lib/rotas.ts")\n',
  'backend/tests/test_d2_manifesto.py': 'M = ler("forge/suites.json")\n',
  'backend/tests/test_d3.py': 'import tests.apoio_x\n',
  'backend/tests/test_d4_parecido.py': '# lê specs/026-x-outro/spec.md; os outros specs e docs ficam de fora\nX = "specs/026-xy/spec.md"\n',
  'backend/tests/test_d5_glossario.py': 'G = RAIZ / "GLOSSARY.md"\n',
  // um teste importado por testes de 4 blocos (a classe do test_auth)
  'backend/tests/test_b3_auth.py': 'def login(): pass\n',
  'backend/tests/test_a4.py': 'from tests.test_b3_auth import login\n',
  'backend/tests/test_c4.py': 'from tests import test_b3_auth\n',
  'backend/tests/sub/__init__.py': '',
  'backend/tests/sub/test_d6.py': 'from ..test_b3_auth import login\n',
  // um teste importado por um conftest (todo o backend) e um teste fora dos blocos
  'backend/tests/test_b4_base.py': 'BASE = 1\n',
  'backend/tests/conftest.py': 'from tests.test_b4_base import BASE\n',
  'backend/tests/test_z_orfao.py': 'pass\n',
  'backend/tests/test_c9_novo.py': 'pass\n',
  // módulos auxiliares
  'backend/tests/apoio_x.py': 'from tests.test_a2 import X\n',
  'backend/tests/ajuda_corpus.py': 'CASOS = RAIZ / "specs/030-y/corpus/casos.json"\n',
  // infraestrutura do E2E
  'backend/tests/e2e_serve.py': 'servir()\n',
  'backend/tests/oauth_falso.py': 'falso()\n',
  // código do backend
  'backend/app/__init__.py': '',
  'backend/app/catalogo.py': 'AMBITOS = []\n',
  'backend/app/servico.py': 'pass\n',
  'backend/requirements.txt': 'fastapi\n',
  // frontend
  'frontend/app/page.tsx': 'export default 1\n',
  'frontend/lib/rotas.ts': 'export const ROTAS = []\n',
  'frontend/lib/equipa.test.mjs': 'import "./equipa.mjs";\n',
  'frontend/lib/ler.test.mjs': "const f = join(RAIZ, 'specs', '031-z', 'tasks.md');\n",
  'frontend/e2e/equipa.spec.ts': 'test("x", () => {});\n',
  'frontend/e2e/doc.spec.ts': "const f = join(__dirname, '..', '..', 'docs', 'agents', 'regras.md');\n",
  // documentação, neutros e o resto
  'specs/026-x/spec.md': '# x\n',
  'docs/agents/regras.md': '# r\n',
  'docs/capturas/ecra.png': 'png',
  'GLOSSARY.md': '# g\n',
  'README.md': '# p\n',
};

function escrever(d, ficheiros) {
  for (const [rel, txt] of Object.entries(ficheiros)) {
    mkdirSync(dirname(join(d, rel)), { recursive: true });
    writeFileSync(join(d, rel), txt);
  }
}

// Cria o projeto numa pasta temporária; devolve { d, limpa }.
export function criarProjeto({ ficheiros = FIXA, manifesto = MANIFESTO, mapa: m = mapa() } = {}) {
  const d = mkdtempSync(join(tmpdir(), 'fv2-afet-'));
  escrever(d, {
    'forge.config.json': JSON.stringify({ versao: 1, projeto: { nome: 'sintetico' }, perfil_stack: 'web-python-ts' }),
    'forge/suites.json': JSON.stringify(manifesto),
    'forge/mapa-suites.json': JSON.stringify(m),
    ...ficheiros,
  });
  return { d, limpa: () => rmSync(d, { recursive: true, force: true }) };
}

// Gerador pseudoaleatório com semente (mulberry32): a mesma semente dá sempre a mesma árvore.
function aleatorio(semente) {
  let a = semente >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Uma árvore de testes Python aleatória. Devolve { ficheiros, importa } onde `importa` é Map(ficheiro → Set dos que ele importa),
// escrito pelo gerador (não lido do texto): é o oráculo. Formas de import usadas: `from tests.x import y`, `from .x import y`,
// `from tests import x`, `import tests.x`, `from ..x import y` (de tests/sub), e um conftest.py que às vezes importa um teste.
export function arvoreAleatoria(semente, { testes = 24, auxiliares = 4 } = {}) {
  const r = aleatorio(semente);
  const escolhe = (l) => l[Math.floor(r() * l.length)];
  const nomes = [];
  for (let i = 0; i < testes; i++) {
    const sub = r() < 0.25;
    nomes.push(`tests/${sub ? 'sub/' : ''}test_${escolhe(BLOCOS)}${i}.py`);
  }
  for (let i = 0; i < auxiliares; i++) nomes.push(`tests/aux_${i}.py`);
  const importa = new Map(nomes.map((n) => [n, new Set()]));
  const linhas = new Map(nomes.map((n) => [n, []]));
  const modulo = (n) => n.replace(/^tests\//, '').replace(/\.py$/, '');
  for (const n of nomes) {
    const k = Math.floor(r() * 3); // 0 a 2 imports por ficheiro
    for (let j = 0; j < k; j++) {
      const alvo = escolhe(nomes);
      if (alvo === n) continue;
      const noSub = n.startsWith('tests/sub/');
      const alvoSub = alvo.startsWith('tests/sub/');
      const m = modulo(alvo).replace('/', '.');
      const base = m.split('.').pop();
      let linha;
      const forma = Math.floor(r() * 4);
      if (forma === 0) linha = `from tests.${m} import algo`;
      else if (forma === 1) linha = `import tests.${m}`;
      else if (forma === 2) linha = alvoSub ? `from tests.sub import ${base}` : `from tests import ${base}`;
      else if (noSub === alvoSub) linha = `from .${base} import algo`; // mesmo pacote: relativo
      else if (noSub && !alvoSub) linha = `from ..${base} import algo`; // de tests/sub para tests
      else linha = `from .sub.${base} import algo`; // de tests para tests/sub
      linhas.get(n).push(linha);
      importa.get(n).add(alvo);
    }
  }
  const ficheiros = { 'backend/tests/__init__.py': '', 'backend/tests/sub/__init__.py': '' };
  for (const n of nomes) ficheiros[`backend/${n}`] = linhas.get(n).join('\n') + '\n';
  // um conftest em ~1/3 das árvores, a importar um teste: quem depende dele leva todo o backend
  if (r() < 0.35) {
    const alvo = escolhe(nomes.filter((n) => !n.includes('aux_')));
    ficheiros['backend/tests/conftest.py'] = `from tests.${modulo(alvo).replace('/', '.')} import algo\n`;
    importa.set('tests/conftest.py', new Set([alvo]));
  }
  return { ficheiros, importa };
}
