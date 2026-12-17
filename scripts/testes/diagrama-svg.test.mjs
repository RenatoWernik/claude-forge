// O desenho de alto nível do README em SVG (opção B): docs/diagrama/forge.json → scripts/desenhar-diagrama.mjs → forge-claro.svg e
// forge-escuro.svg. Oráculos fechados:
//   - os SVG guardados são byte a byte os que a fonte gera agora (nunca desatualizados à mão);
//   - cada caminho que um cartão cita existe no Forge (o mesmo oráculo dos diagramas Mermaid, scripts/oraculo-diagramas.mjs), cada linha
//     monoespaçada é um desses caminhos ou um comando do CLI com opções que ele tem, e o texto de todos os cartões passa no mesmo oráculo;
//   - o desenho cobre as partes do Forge (PARTES);
//   - cores: cada cor de texto tem contraste ≥ 4,5:1 com o cartão e com a página, e cada linha ≥ 3:1 com a página, nos dois temas.
// Os casos negativos provam que morde.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RAIZ } from '../../nucleo/testes/apoio/oraculos-de-texto.mjs';
import { SAIDAS, TEMAS, desenhar, lerFonte } from '../desenhar-diagrama.mjs';
import { caminhoValido, contraste, partesEmFalta, problemasDoTexto } from '../oraculo-diagramas.mjs';

const fonte = lerFonte();

export function problemasDaFonte(f) {
  const p = [];
  for (const c of f.cartoes) {
    for (const x of c.caminhos) if (!caminhoValido(x)) p.push(`${c.id}: ${x}: caminho que não existe no Forge nem está em GERADOS`);
    for (const [k, s] of c.linhas) {
      p.push(...problemasDoTexto(s, { scripts: c.caminhos }).map((x) => `${c.id}: ${x}`));
      if (k === 'mono' && !c.caminhos.includes(s) && !/^forge [a-z]/.test(s)) p.push(`${c.id}: «${s}» monoespaçado que não é um caminho do cartão nem um comando`);
    }
  }
  return p;
}

export function problemasDasCores(temas) {
  const p = [];
  for (const [nome, t] of Object.entries(temas)) {
    const textos = { texto: t.texto, mono: t.mono, mudo: t.mudo, ok: t.ok, nao: t.nao, ...Object.fromEntries(Object.entries(t.partes).map(([k, v]) => [`parte ${k}`, v])) };
    for (const [k, cor] of Object.entries(textos)) for (const fundo of [t.cartao, t.pagina]) {
      const c = contraste(cor, fundo);
      if (c < 4.5) p.push(`${nome}: ${k} ${cor} sobre ${fundo}: ${c.toFixed(2)} < 4,5`);
    }
    for (const [k, cor] of Object.entries({ linha: t.linha, principal: t.principal })) {
      const c = contraste(cor, t.pagina);
      if (c < 3) p.push(`${nome}: ${k} ${cor} sobre ${t.pagina}: ${c.toFixed(2)} < 3`);
    }
  }
  return p;
}

test('os SVG guardados são os que a fonte gera agora, nos dois temas', () => {
  for (const [tema, f] of Object.entries(SAIDAS)) assert.equal(readFileSync(join(RAIZ, f), 'utf8'), desenhar(fonte, tema), `${f}: corra node scripts/desenhar-diagrama.mjs`);
});

test('cada caminho, comando e opção do desenho existe, e o desenho cobre as partes do Forge', () => {
  assert.deepEqual(problemasDaFonte(fonte), []);
  const texto = fonte.cartoes.flatMap((c) => [c.titulo, ...c.caminhos, ...c.linhas.map(([, s]) => s)]).join('\n');
  assert.deepEqual(partesEmFalta(texto), []);
  assert.ok(fonte.cartoes.filter((c) => c.col === 'C').length >= 6, 'o caminho de um ticket tem pelo menos 6 cartões');
});

test('as cores leem-se nos dois temas: texto ≥ 4,5:1 no cartão e na página, linhas ≥ 3:1 na página', () => {
  assert.deepEqual(problemasDasCores(TEMAS), []);
});

test('o oráculo morde: caminho inventado, monoespaçado sem caminho, comando inventado, cor ilegível, SVG desatualizado, texto que não cabe', () => {
  const um = (c) => ({ ...fonte, cartoes: [{ id: 'x', col: 'C', fila: 1, parte: 'inst', titulo: 'X', caminhos: [], linhas: [], ...c }] });
  assert.ok(problemasDaFonte(um({ caminhos: ['nucleo/motor/nao-existe.mjs'] })).some((x) => /nao-existe\.mjs: caminho/.test(x)));
  assert.ok(problemasDaFonte(um({ linhas: [['mono', 'nucleo/motor/executor.mjs']] })).some((x) => /monoespaçado que não é um caminho/.test(x)));
  assert.ok(problemasDaFonte(um({ linhas: [['mono', 'forge atualizar']] })).some((x) => /forge atualizar: comando/.test(x)));
  assert.ok(problemasDaFonte(um({ linhas: [['mono', 'forge init --nao-existe']] })).some((x) => /--nao-existe: opção/.test(x)));
  const cinzento = { ...TEMAS, escuro: { ...TEMAS.escuro, mono: '#3d444d' } };
  assert.ok(problemasDasCores(cinzento).some((x) => /escuro: mono #3d444d/.test(x)));
  const outra = { ...fonte, titulo: 'Outro título' };
  assert.notEqual(desenhar(outra, 'claro'), readFileSync(join(RAIZ, SAIDAS.claro), 'utf8'));
  assert.throws(() => desenhar(um({ linhas: [['texto', 'um texto muito comprido que nunca caberia num cartão destes']] }), 'claro'), /não cabe/);
});
