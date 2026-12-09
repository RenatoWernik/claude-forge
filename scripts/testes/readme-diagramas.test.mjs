// Os diagramas Mermaid de qualquer .md de docs/ ou guias/ (no repositório privado, a arquitetura detalhada) e o diagrama do README.md
// (o desenho SVG escuro de docs/diagrama/, por decisão do responsável). Reprova: um caminho, um comando ou uma opção de um diagrama que
// não existe no Forge, um diagrama que o GitHub desenha mal num dos temas, ou um README sem o desenho escuro, com outro diagrama ao lado.
// As regras e os oráculos fechados estão em scripts/oraculo-diagramas.mjs; o desenho confere-o o diagrama-svg.test. Com mais de um
// ficheiro de diagramas, cada entrada de GERADOS é citada. Os casos negativos provam que o oráculo morde.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { RAIZ } from '../../nucleo/testes/apoio/oraculos-de-texto.mjs';
import { GERADOS, PARTES, blocosMermaid, contraste, instalado, partesEmFalta, problemasDosDiagramas } from '../oraculo-diagramas.mjs';

const ler = (f) => readFileSync(join(RAIZ, f), 'utf8');

// os .md com diagramas: o README.md e os de docs/ e guias/ que tenham um bloco mermaid
function ficheirosComDiagramas() {
  const fs = ['README.md'];
  const andar = (d) => {
    if (!existsSync(join(RAIZ, d))) return;
    for (const n of readdirSync(join(RAIZ, d))) {
      const f = `${d}/${n}`;
      if (statSync(join(RAIZ, f)).isDirectory()) andar(f);
      else if (n.endsWith('.md') && ler(f).includes('```mermaid')) fs.push(f);
    }
  };
  andar('docs');
  andar('guias');
  return fs;
}

const md = (corpo) => `\`\`\`mermaid\nflowchart TD\n${corpo}\n\`\`\`\n`;

test('o contraste segue a WCAG 2: preto sobre branco 21, branco sobre branco 1, e o par do tema escuro do GitHub', () => {
  assert.equal(contraste('#000000', '#ffffff').toFixed(1), '21.0');
  assert.equal(contraste('#fff', '#ffffff').toFixed(1), '1.0');
  assert.ok(contraste('#e6edf3', '#0d1117') > 15);
});

test('o oráculo morde: caminho, comando, opção, aspas, cores, click e arestas com texto inventados reprovam', () => {
  const casos = [
    [md('  A["nucleo/motor/nao-existe.mjs"]'), /nucleo\/motor\/nao-existe\.mjs: caminho/],
    [md('  A[".forge/inventado.json"]'), /\.forge\/inventado\.json: caminho/],
    [md('  A["perfil-inventado.json"]'), /perfil-inventado\.json: caminho/],
    [md('  A["bin/forge.mjs<br/>forge atualizar"]'), /forge atualizar: comando/],
    [md('  A["nucleo/motor/merge-verificado.mjs<br/>--nao-existe"]'), /--nao-existe: opção/],
    // a opção existe, mas no script errado: o contexto da aresta é o do nó que ela liga
    [md('  A["nucleo/motor/executor.mjs"]\n  B["saída 0"]\n  A -->|"--lote-pronto"| B'), /--lote-pronto: opção/],
    [md('  A[texto sem aspas]'), /rótulo de nó sem aspas/],
    [md('  A["a"] -->|sem aspas| B["b"]'), /rótulo de aresta sem aspas/],
    [md('  A["a"] -- texto --> B["b"]'), /aresta com texto no meio/],
    [md('  A["a"]\n  click A "x"'), /click não é permitido/],
    [md('  A["linha um<br>linha dois"]'), /quebra de linha/],
    [md('  subgraph S["1. Instalação"]\n    A["a"]\n  end'), /lista de markdown/],
    [md('  A["a"] -->|"2) depois"| B["b"]'), /lista de markdown/],
    ['```mermaid\nsequenceDiagram\n  A->>B: x\n```\n', /sem flowchart/],
    // cores: fundo sem a cor do texto, contraste baixo, linha que some num dos fundos, cor fora de um estilo, tema ilegível
    [md('  A["a"]\n  classDef x fill:#ddf4ff,stroke:#0969da'), /fundo sem a cor do texto/],
    [md('  A["a"]\n  classDef x fill:#ddf4ff,stroke:#0969da,color:#8fb8e0'), /contraste .* < 4,5/],
    [md('  A["a"]\n  style A fill:#1a7f37,color:#0d1117'), /contraste .* < 4,5/],
    [md('  A["a"] --> B["b"]\n  linkStyle 0 stroke:#30363d,stroke-width:3px'), /linha #30363d .* sobre #0d1117/],
    [md('  A["a"] --> B["b"]\n  linkStyle 0 stroke:#f6f8fa'), /linha #f6f8fa .* sobre #ffffff/],
    ['```mermaid\n%%{init: {"theme": "base", "themeVariables": {"textColor": "#6e7781", "edgeLabelBackground": "#0d1117"}}}%%\nflowchart TD\n  A["a"]\n```\n', /textColor .* < 4,5/],
    ['```mermaid\n%%{init: {theme: base}}%%\nflowchart TD\n  A["a"]\n```\n', /sem JSON válido/],
  ];
  for (const [texto, esperado] of casos) {
    const { problemas } = problemasDosDiagramas(texto);
    assert.ok(problemas.some((x) => esperado.test(x)), `${texto} → ${JSON.stringify(problemas)}`);
  }
  // e o que existe passa: caminhos do Forge, o instalado (forge/), um gerado, a opção no script do nó ligado e no uso do CLI, as formas
  // (estádio, cilindro, sub-rotina, hexágono), setas grossas e tracejadas, e cores com contraste
  const bom = [
    '```mermaid',
    '%%{init: {"theme": "base", "themeVariables": {"lineColor": "#6e7781", "textColor": "#1f2328", "edgeLabelBackground": "#ffffff"}}}%%',
    'flowchart TD',
    '  A[["nucleo/motor/merge-verificado.mjs<br/>verifica()"]]',
    '  B(["forge/motor/executor.mjs<br/>perfis/stack/"])',
    '  C[(".forge/lotes-prontos.json")]',
    '  D{{"bin/forge.mjs<br/>forge init"}}',
    '  A ==>|"--lote-pronto"| C',
    '  D -.->|"--sim"| B',
    '  B --> A',
    '  classDef x fill:#ddf4ff,stroke:#0969da,color:#0a3069',
    '  class A,B x',
    '  style D fill:#1a7f37,stroke:#116329,color:#ffffff',
    '  linkStyle 0 stroke:#1f6feb,stroke-width:3px',
    '```',
  ].join('\n');
  assert.deepEqual(problemasDosDiagramas(bom).problemas, []);
  // a cobertura das partes morde: um diagrama só com a instalação deixa as outras 6 em falta
  assert.deepEqual(partesEmFalta(md('  A["forge init<br/>nucleo/detetor.mjs"]')), Object.keys(PARTES).filter((p) => p !== 'instalação'));
});

test('a lista GERADOS é fechada: cada escritor existe e contém a marca, nada nela existe no Forge, e (com a arquitetura detalhada) cada entrada é citada', () => {
  const fs = ficheirosComDiagramas();
  const citados = new Set(fs.flatMap((f) => problemasDosDiagramas(ler(f)).caminhos));
  for (const g of GERADOS) {
    assert.ok(existsSync(join(RAIZ, g.escritor)), `${g.caminho}: escritor ${g.escritor} não existe`);
    assert.ok(ler(g.escritor).includes(g.marca), `${g.caminho}: ${g.escritor} não contém ${g.marca}`);
    assert.ok(!existsSync(join(RAIZ, instalado(g.caminho))), `${g.caminho} existe no Forge: não é gerado, tire-o da lista`);
    if (fs.length > 1) assert.ok(citados.has(g.caminho), `${g.caminho}: entrada de GERADOS que nenhum diagrama cita (tire-a da lista)`);
  }
});

test('cada caminho, comando, opção e cor dos diagramas está certo; o README mostra um diagrama só, o desenho escuro', () => {
  const fs = ficheirosComDiagramas();
  for (const f of fs) {
    const r = problemasDosDiagramas(ler(f));
    assert.deepEqual(r.problemas, [], f);
  }
  // decisão do responsável (09/12): um diagrama só no README, o SVG escuro em qualquer tema (fundo próprio); nenhum bloco mermaid
  // (a opção A saiu); a cobertura das partes e os contrastes dele confere-os o diagrama-svg.test
  const readme = ler('README.md');
  assert.equal(blocosMermaid(readme).length, 0, 'o README não tem blocos mermaid: o diagrama é o SVG');
  const imagens = [...readme.matchAll(/<img [^>]*src="(docs\/diagrama\/[\w-]+\.svg)"/g)].map((m) => m[1]);
  assert.deepEqual(imagens, ['docs/diagrama/forge-escuro.svg'], 'o README mostra uma vez a variante escura do desenho');
  // as imagens que o README cita por <img src> ou <source srcset> existem
  for (const m of readme.matchAll(/(?:src|srcset)="([^"]+)"/g)) if (!/^[a-z]+:/i.test(m[1])) assert.ok(existsSync(join(RAIZ, m[1])), `${m[1]}: imagem que não existe`);
});
