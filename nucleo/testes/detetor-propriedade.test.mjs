// Propriedade do detetor (P19c, critério 3): 200 árvores geradas com os marcadores do catálogo e ruído (semente fixa). Para cada uma:
// nunca lança, nunca escreve (instantâneo da árvore antes e depois), duas corridas dão o mesmo, e cada proposta tem evidências que batem
// nos marcadores do seu perfil (relativas à pasta proposta), dentro da profundidade e fora das pastas ignoradas.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { detetar, globParaRegex } from '../detetor.mjs';

const CATALOGO = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'perfis', 'stack');
const PERFIS = Object.fromEntries(readdirSync(CATALOGO).filter((n) => existsSync(join(CATALOGO, n, 'perfil.json'))).map((n) => [n, JSON.parse(readFileSync(join(CATALOGO, n, 'perfil.json'), 'utf8'))]));
const globsDe = (p) => [...(p.detecao?.marcadores ?? []), ...(p.detecao?.todos ?? []), ...(p.detecao?.variantes ?? []).flatMap((v) => [...(v.marcadores ?? []), ...(v.contem ?? []).map((c) => c.ficheiro)])];
const IGNORAR = new Set(Object.values(PERFIS).flatMap((p) => p.detecao?.ignorar ?? []));
const MARCADORES = [...new Set(Object.values(PERFIS).flatMap(globsDe))].map((g) => g.replaceAll('*', 'x'));
const RUIDO = ['README.md', 'notas.txt', 'src/a.txt', 'docs/b.md', 'img.bin', 'Makefile', 'LICENSE'];
const PASTAS = ['.', '.', 'a', 'b', 'a/c', 'b/d/e', 'x/y/z/w', 'a/b/c/d/e', 'node_modules/p', 'vendor', 'build/out'];

function prng(semente) {
  let s = semente >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function instantaneo(d) {
  const r = [];
  const andar = (p, rel) => {
    for (const e of readdirSync(p, { withFileTypes: true })) {
      const f = join(p, e.name), rr = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { r.push(`${rr}/`); andar(f, rr); } else { const s = statSync(f); r.push(`${rr} ${s.size} ${s.mtimeMs}`); }
    }
  };
  andar(d, '');
  return r.sort().join('\n');
}

test('propriedade: 200 árvores geradas (semente fixa) — nunca lança, nunca escreve, determinístico, evidências dos marcadores do perfil', () => {
  const r = prng(19_0309);
  const escolhe = (l) => l[Math.floor(r() * l.length)];
  const base = mkdtempSync(join(tmpdir(), 'forge-detetor-prop-'));
  try {
    for (let i = 0; i < 200; i++) {
      const d = join(base, String(i));
      mkdirSync(d);
      const n = Math.floor(r() * 8);
      for (let k = 0; k < n; k++) {
        const f = r() < 0.7 ? escolhe(MARCADORES) : escolhe(RUIDO);
        const pasta = escolhe(PASTAS);
        const caminho = join(d, pasta === '.' ? f : `${pasta}/${f}`);
        mkdirSync(dirname(caminho), { recursive: true });
        writeFileSync(caminho, r() < 0.2 ? 'dependencies:\n  flutter:\n    sdk: flutter\n' : r() < 0.1 ? Buffer.from([0, 0xff, 1]) : 'x\n');
      }
      const antes = instantaneo(d);
      let a, b;
      assert.doesNotThrow(() => { a = detetar(d, { catalogos: [CATALOGO] }); b = detetar(d, { catalogos: [CATALOGO] }); }, `árvore ${i}`);
      assert.equal(instantaneo(d), antes, `árvore ${i}: o detetor escreveu`);
      assert.deepEqual(a, b, `árvore ${i}: duas corridas diferentes`);
      assert.ok(a.length >= 1, `árvore ${i}: sem proposta (o generico é o mínimo)`);
      for (const x of a) {
        assert.ok(PERFIS[x.perfil], `árvore ${i}: perfil ${x.perfil} fora do catálogo`);
        if (x.perfil === 'generico') { assert.equal(a.length, 1); assert.deepEqual(x.evidencias, []); continue; }
        assert.ok(x.evidencias.length, `árvore ${i}: ${x.perfil} sem evidências`);
        const pastas = x.pasta === '.' ? [] : x.pasta.split('/');
        assert.ok(pastas.length <= 4 && !pastas.some((s) => IGNORAR.has(s)), `árvore ${i}: pasta ${x.pasta}`);
        const globs = globsDe(PERFIS[x.perfil]).map(globParaRegex);
        for (const e of x.evidencias) {
          const rel = x.pasta === '.' ? e : e.slice(x.pasta.length + 1);
          assert.ok((x.pasta === '.' || e.startsWith(`${x.pasta}/`)) && globs.some((g) => g.test(rel)), `árvore ${i}: ${e} não é marcador de ${x.perfil} em ${x.pasta}`);
        }
      }
    }
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
