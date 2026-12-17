// Gancho `grafo` da entrada da fila (P11) para Python: o grafo inverso das importações (porta do grafo do entrada-fila.mjs do projeto anterior, #549).
// O núcleo (forge/motor/entrada-fila.mjs) só percorre o grafo; este módulo sabe ler `import`/`from ... import` (regex como o afetadas: um import preguiçoso
// dentro de uma função também conta; um texto de docstring que pareça um import só sobre-seleciona).
// Configuração (no entrada_fila do perfil): `python: { pasta: "<pasta do projeto Python, a partir da raiz>", globs: ["app/**/*.py", "tests/**/*.py"] }`.
// Os `conftest.py` nunca arrastam ninguém (senão todo o teste da pasta corria).
import { globSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';

const IMPORTA = /^[ \t]*(?:from[ \t]+(\.*)([\w.]*)[ \t]+import[ \t]*(\([^)]*\)|[^\n#]*)|import[ \t]+([\w., \t]+))/gm;
const norm = (f) => f.replaceAll('\\', '/');
const junta = (...p) => { const q = p.filter(Boolean); return q.length ? posix.join(...q) : ''; };

export function importsDe(texto) {
  const r = [];
  for (const m of texto.matchAll(IMPORTA)) {
    if (m[4] !== undefined) { for (const x of m[4].split(',')) { const mod = x.trim().split(/\s+/)[0]; if (mod) r.push({ nivel: 0, modulo: mod, nomes: [] }); } }
    else r.push({ nivel: m[1].length, modulo: m[2], nomes: m[3].replace(/[()]/g, '').split(',').map((n) => n.trim().split(/\s+/)[0]).filter(Boolean) });
  }
  return r;
}
// os ficheiros (relativos à pasta Python) que o ficheiro `f` importa; importar um submódulo importa também os `__init__.py` dos pacotes acima
function alvosDe(f, imps, todos) {
  const fora = new Set();
  const acha = (p) => {
    for (const c of [`${p}.py`, junta(p, '__init__.py')]) {
      if (!p || !todos.has(c)) continue;
      fora.add(c);
      for (let d = posix.dirname(c); d && d !== '.'; d = posix.dirname(d)) if (todos.has(`${d}/__init__.py`)) fora.add(`${d}/__init__.py`);
    }
  };
  for (const im of imps) {
    let bases;
    if (im.nivel) { let b = posix.dirname(f); for (let i = 1; i < im.nivel; i++) b = posix.dirname(b); bases = [b === '.' ? '' : b]; }
    else bases = ['', posix.dirname(f) === '.' ? '' : posix.dirname(f)]; // `import apoio` num teste vê o vizinho
    for (const b of bases) {
      const mod = junta(b, ...im.modulo.split('.'));
      acha(mod);
      for (const n of im.nomes) acha(junta(mod, n));
    }
  }
  fora.delete(f);
  return fora;
}
// Map(ficheiro → Set dos ficheiros que o importam), caminhos a partir da raiz do repositório
export function grafo(raiz, config) {
  const pasta = (config.python?.pasta ?? '').replace(/\/$/, ''), globs = config.python?.globs ?? ['**/*.py'];
  const cwd = join(raiz, pasta), todos = new Set(globs.flatMap((g) => globSync(g, { cwd }).map(norm))), de = (f) => (pasta ? `${pasta}/${f}` : f);
  const rev = new Map();
  for (const f of todos) {
    if (/(^|\/)conftest\.py$/.test(f)) continue;
    for (const alvo of alvosDe(f, importsDe(readFileSync(join(cwd, f), 'utf8')), todos)) (rev.get(de(alvo)) ?? rev.set(de(alvo), new Set()).get(de(alvo))).add(de(f));
  }
  return rev;
}
