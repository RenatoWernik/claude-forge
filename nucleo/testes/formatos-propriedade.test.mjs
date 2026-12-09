// Regra contra o verde falso (P19a, ADR-0020 decisão 3), como propriedade: 500 casos de um gerador com semente fixa, saídas que batem, que não batem e que
// batem em parte, nos três modos, × os códigos de saída 0, 1 e outro. Para cada caso: nunca lança; saída ≠ 0 ou falhados > 0 ⇒ nunca «pass»; «pass» ⇒
// saída 0, falhados 0 e contagens lidas; nada lido ⇒ «contagens: não lidas» com pass, fail e skip a null (nunca «0 saltados»); lido ⇒ as contagens EXATAS
// que o gerador escreveu.
import test from 'node:test';
import assert from 'node:assert/strict';
import { compilarFormato, contagensResumo } from '../motor/formatos.mjs';
import { estadoDe } from '../motor/executor.mjs';

const SEMENTE = 20261209, CASOS = 500;
function aleatorio(s) { return () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; }; }

const DECL = {
  soma: compilarFormato('soma', { tipo: 'resumo', modo: 'soma', expressoes: ['^(?<passados>\\d+) bons\\b', '^(?<falhados>\\d+) maus\\b', '^(?<erros>\\d+) erros\\b', '^(?<saltados>\\d+) saltos\\b'] }),
  ultima: compilarFormato('ultima', { tipo: 'resumo', modo: 'ultima', linha: '^resumo:', expressoes: ['(?<total>\\d+) testes', '(?<falhados>\\d+) maus', '(?<saltados>\\d+) saltos'] }),
  ocorrencias: compilarFormato('ocorrencias', { tipo: 'resumo', modo: 'ocorrencias', expressoes: ['^--- (?<passados>OK) ', '^--- (?<falhados>KO) ', '^--- (?<saltados>SALTO) '] }),
};
const RUIDO = ['', 'a correr…', 'bons 3', '3bons', 'resumo sem números', '--- OKAY x', 'maus: 2', 'x 4 maus', '-- KO y', 'resumo de 4 testes'];

// um caso: o texto e o que o gerador sabe dele ({ lidas, pass, fail, skip })
function caso(r) {
  const modo = ['soma', 'ultima', 'ocorrencias'][Math.floor(r() * 3)], n = () => Math.floor(r() * 5), linhas = [];
  const certo = { pass: 0, fail: 0, skip: 0 };
  let lidas = false, ultima = null;
  const k = Math.floor(r() * 8);
  for (let i = 0; i < k; i++) {
    const tipo = r();
    if (tipo < 0.45) linhas.push(RUIDO[Math.floor(r() * RUIDO.length)]); // não bate (ou bate em parte)
    else if (modo === 'soma') {
      const [pa, fa, er, sa] = [n(), n(), n(), n()], qual = Math.floor(r() * 4);
      linhas.push([`${pa} bons`, `${fa} maus`, `${er} erros`, `${sa} saltos`][qual]);
      if (qual === 0) certo.pass += pa; else if (qual === 1) certo.fail += fa; else if (qual === 2) certo.fail += er; else certo.skip += sa;
      lidas = true;
    } else if (modo === 'ultima') {
      const [fa, sa] = [n(), n()], pa = n(), total = pa + fa + sa;
      linhas.push(`resumo: ${total} testes, ${fa} maus, ${sa} saltos`);
      ultima = { pass: pa, fail: fa, skip: sa };
      lidas = true;
    } else {
      const qual = Math.floor(r() * 3);
      linhas.push(`--- ${['OK', 'KO', 'SALTO'][qual]} t${i}`);
      certo[['pass', 'fail', 'skip'][qual]]++;
      lidas = true;
    }
  }
  const status = [0, 1, [2, 3, 127, 137, 255][Math.floor(r() * 5)]][Math.floor(r() * 3)];
  return { modo, texto: linhas.join(r() < 0.5 ? '\n' : '\r\n'), status, lidas, certo: modo === 'ultima' ? ultima : certo };
}

test(`propriedade (${CASOS} casos, semente ${SEMENTE}): vermelho com saída ≠ 0 ou falhados > 0; verde só com saída 0, 0 falhados e contagens lidas`, () => {
  const r = aleatorio(SEMENTE), vistos = { lidas: 0, nao: 0, status: new Set(), modos: new Set() };
  for (let i = 0; i < CASOS; i++) {
    const c = caso(r);
    let cont, estado;
    assert.doesNotThrow(() => { cont = contagensResumo(DECL[c.modo], c.texto); estado = estadoDe(c.status, cont); }, `caso ${i}`);
    const id = `caso ${i} (${c.modo}, saída ${c.status}): ${JSON.stringify(c.texto)} → ${JSON.stringify(cont)} ${estado}`;
    if (c.status !== 0 || (cont.fail ?? 0) > 0) assert.notEqual(estado, 'pass', id);
    if (estado === 'pass') assert.ok(c.status === 0 && cont.fail === 0 && cont.pass !== null, id);
    if (!c.lidas) {
      assert.deepEqual([cont.pass, cont.fail, cont.skip, cont.motivo], [null, null, null, 'contagens: não lidas'], id);
      assert.notEqual(estado, 'pass', id);
    } else assert.deepEqual([cont.pass, cont.fail, cont.skip], [c.certo.pass, c.certo.fail, c.certo.skip], id);
    vistos[c.lidas ? 'lidas' : 'nao']++; vistos.status.add(c.status === 0 || c.status === 1 ? c.status : 'outro'); vistos.modos.add(c.modo);
  }
  // o gerador cobre as classes (senão a propriedade não prova nada)
  assert.ok(vistos.lidas > 50 && vistos.nao > 50, JSON.stringify(vistos));
  assert.deepEqual([...vistos.status].sort(), [0, 1, 'outro']);
  assert.equal(vistos.modos.size, 3);
});
