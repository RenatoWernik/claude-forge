// Seletor das suítes afetadas do perfil web-python-ts (porta das regras de linguagem do afetadas.mjs do projeto anterior em versão anterior).
// O núcleo (forge/motor/afetadas.mjs) só conhece grupos, «sempre», catálogos, documentos e a regra conservadora; este seletor
// afina o que é de Python e do Playwright:
//   - um ficheiro de teste do backend dá o bloco do pytest que o nomeia (o mesmo glob que o pytest-bloco.mjs expande) e os blocos
//     de todos os testes que o importam, direta ou indiretamente; um import de conftest.py, ou um teste que nenhum bloco nomeia,
//     dá todo o backend;
//   - a infraestrutura do E2E (os scripts de tests/ que o Playwright arranca: `infra_e2e` do mapa) dá ainda todos os shards do E2E;
//   - como LEITOR de um catálogo ou de um documento: um teste do backend dá o seu bloco; um módulo auxiliar dá os blocos dos testes
//     que o importam; um spec do E2E dá todos os shards (partem por índice: só valem juntos); um unitário do frontend dá a suíte deles.
// O mapa diz onde estão as coisas: grupos.backend { raiz, infra_e2e }, grupos.frontend { raiz, e2e, prefixo_e2e, unitarios, suite_unitarios }.
import { globSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { ficheirosDoBloco } from './pytest-bloco.mjs';

// o `comando` de uma suíte pytest como lista de tokens (o que o pytest-bloco.mjs lê)
const tokens = (s) => (Array.isArray(s.comando) ? s.comando : String(s.comando).split(/\s+/));
const norm = (f) => f.replaceAll('\\', '/');

// Os imports entre ficheiros de <backend>/tests (from x import y, import x), resolvidos para ficheiros: relativos (pelo diretório e pelo
// nível dos pontos), `tests.x`, e o nome solto de um módulo vizinho. Um import que não dá ficheiro (biblioteca, app.*) não conta.
// Imports dinâmicos (importlib) não são lidos.
const IMPORTA = /^[ \t]*(?:from[ \t]+(\.*)([\w.]*)[ \t]+import[ \t]*(\([^)]*\)|[^\n#]*)|import[ \t]+([\w., \t]+))/gm;
export function grafo(dirBackend) {
  // Map(ficheiro → Set dos que o importam), relativos à pasta do backend
  const todos = new Set(globSync('tests/**/*.py', { cwd: dirBackend }).map(norm));
  const alvo = (base, mod) => [`${posix.join(base, ...mod.split('.').filter(Boolean))}.py`, posix.join(base, ...mod.split('.').filter(Boolean), '__init__.py')];
  const rev = new Map();
  for (const f of todos) {
    const dir = posix.dirname(f);
    const src = readFileSync(join(dirBackend, f), 'utf8');
    for (const m of src.matchAll(IMPORTA)) {
      const cands = [];
      if (m[4] !== undefined) {
        for (const x of m[4].split(',')) {
          const mod = x.trim().split(/\s+/)[0];
          for (const b of ['', dir, 'tests']) cands.push(...alvo(b, mod));
        }
      } else {
        const pontos = m[1];
        const mod = m[2];
        const nomes = m[3].replace(/[()]/g, '').split(',').map((n) => n.trim().split(/\s+/)[0]).filter(Boolean);
        let bases;
        if (pontos) {
          let d = dir;
          for (let i = 1; i < pontos.length; i++) d = posix.dirname(d);
          bases = [d, dir];
        } else bases = ['', dir, 'tests'];
        for (const b of bases) {
          cands.push(...alvo(b, mod));
          for (const n of nomes) cands.push(...alvo(posix.join(b, ...mod.split('.').filter(Boolean)), n));
        }
      }
      for (const c of new Set(cands)) if (c !== f && todos.has(c)) (rev.get(c) ?? rev.set(c, new Set()).get(c)).add(f);
    }
  }
  return rev;
}

// os ficheiros (relativos à pasta do backend) que importam `rel`, direta ou indiretamente
export function dependentes(rev, rel) {
  const vistos = new Set();
  const fila = [rel];
  while (fila.length) for (const d of rev.get(fila.pop()) ?? []) if (!vistos.has(d)) {
    vistos.add(d);
    fila.push(d);
  }
  return vistos;
}

export function criarSeletor({ raiz, suites, mapa }) {
  const be = mapa.grupos?.backend ?? {};
  const fe = mapa.grupos?.frontend ?? {};
  if (!be.raiz || !fe.raiz) throw new Error('mapa: o perfil web-python-ts precisa de grupos.backend.raiz e grupos.frontend.raiz');
  const B = `${be.raiz.replace(/\/$/, '')}/`;
  const F = `${fe.raiz.replace(/\/$/, '')}/`;
  const dirBackend = join(raiz, be.raiz);
  const pastaE2e = `${F}${fe.e2e ?? 'e2e'}`;
  const prefixoE2e = fe.prefixo_e2e ?? 'e2e-';
  const reUnit = new RegExp(`^${F.replace(/[.]/g, '\\.')}${(fe.unitarios ?? 'lib/').replace(/[.]/g, '\\.')}.*\\.test\\.mjs$`);
  const suiteUnit = fe.suite_unitarios ?? 'test-unit';
  const eTeste = (f) => new RegExp(`^${B.replace(/[.]/g, '\\.')}tests/(.*/)?([^/]*_test|test_[^/]*)\\.py$`).test(f);
  const doGrupo = (g) => suites.filter((s) => s.grupo === g);
  const e2e = () => suites.filter((s) => s.nome.startsWith(prefixoE2e));
  let infra;
  const eInfra = (rel) => (infra ??= new Set((be.infra_e2e ?? ['tests/e2e_*.py']).flatMap((g) => globSync(g, { cwd: dirBackend }).map(norm)))).has(rel);
  let blocos;
  let rev;
  const donos = (rel) => {
    blocos ??= doGrupo('backend').map((s) => [s, new Set(ficheirosDoBloco(dirBackend, tokens(s)))]);
    return blocos.filter(([, fs]) => fs.has(rel)).map(([s]) => s);
  };

  return {
    // os ficheiros onde se procuram referências a documentos
    globsLeitores: [`${B}tests/**/*.py`, `${pastaE2e}/**/*.ts`, `${pastaE2e}/**/*.tsx`, `${pastaE2e}-support/**/*.ts`, `${F}${fe.unitarios ?? 'lib/'}**/*.test.mjs`],

    validarLeitor(t) {
      if (!(t.startsWith(B) || t.startsWith(`${pastaE2e}/`) || reUnit.test(t))) {
        throw new Error(`mapa-suites.json: o leitor ${t} não é um teste do backend, do E2E nem um unitário do frontend`);
      }
    },

    // as suítes que correm um ficheiro que LÊ outro (catálogo, documento); null = o perfil não o conhece
    suitesDoLeitor(t) {
      if (t.startsWith(B)) {
        const rel = t.slice(B.length);
        if (eTeste(t)) return donos(rel);
        // um módulo auxiliar (corpus, semente): os blocos dos testes que o importam; um script da infraestrutura do E2E: os shards do E2E
        const deps = [...dependentes((rev ??= grafo(dirBackend)), rel)].flatMap((d) => donos(d));
        return [...deps, ...(eInfra(rel) ? e2e() : [])];
      }
      if (t.startsWith(`${pastaE2e}/`)) return e2e();
      if (reUnit.test(t)) return suites.filter((x) => x.nome === suiteUnit);
      return null;
    },

    // as suítes de um ficheiro do diff, com a regra; null = o perfil não o afina (o núcleo aplica a regra do grupo)
    suitesDoFicheiro(f) {
      if (!f.startsWith(B)) return null;
      const rel = f.slice(B.length);
      const out = [];
      if (eInfra(rel)) for (const s of e2e()) out.push({ suite: s, regra: 'infraestrutura do E2E', ficheiro: f });
      const dono = eTeste(f) ? donos(rel) : [];
      const deps = dono.length ? dependentes((rev ??= grafo(dirBackend)), rel) : new Set();
      if (dono.length && ![...deps].some((d) => posix.basename(d) === 'conftest.py')) {
        for (const s of dono) out.push({ suite: s, regra: 'bloco do teste', ficheiro: f });
        for (const d of deps) for (const s of donos(d)) out.push({ suite: s, regra: 'importa o teste alterado', ficheiro: `${f} ← ${d}` });
      } else {
        const regra = eTeste(f) ? (dono.length ? 'conftest importa o teste' : 'teste fora dos blocos') : 'backend';
        for (const s of doGrupo('backend')) out.push({ suite: s, regra, ficheiro: f });
      }
      return out;
    },
  };
}
