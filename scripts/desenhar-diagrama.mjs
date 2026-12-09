// Desenha o diagrama de alto nível do README (opção B) a partir de docs/diagrama/forge.json: um SVG para o tema claro e outro para o
// escuro do GitHub (o README escolhe-os com <picture> e prefers-color-scheme). Só a biblioteca padrão; a saída é determinística.
//   node scripts/desenhar-diagrama.mjs              escreve docs/diagrama/forge-claro.svg e forge-escuro.svg
//   node scripts/desenhar-diagrama.mjs --verificar  sai 1 se os SVG guardados não forem os que a fonte gera agora
// Colunas L, C e R (C é o caminho de um ticket, de cima para baixo, ligado por setas grossas); um cartão por fila e coluna; cada cartão
// de lado liga-se ao do centro da mesma fila (tracejado se for opcional), salvo «ligacao»: false. Um texto mais largo do que o cartão
// recusa o desenho (estimativa pela largura média dos carateres), para nada sair cortado.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const FONTE = 'docs/diagrama/forge.json';
export const SAIDAS = { claro: 'docs/diagrama/forge-claro.svg', escuro: 'docs/diagrama/forge-escuro.svg' };

// as cores dos dois temas (os fundos são os das páginas do GitHub); o teste confere os contrastes
export const TEMAS = {
  claro: {
    pagina: '#ffffff', cartao: '#ffffff', borda: '#d0d7de', texto: '#1f2328', mono: '#57606a', mudo: '#59636e', linha: '#6e7781', principal: '#0969da',
    ok: '#1a7f37', nao: '#cf222e',
    partes: { inst: '#0969da', proc: '#8250df', gate: '#cf222e', eng: '#1a7f37', ci: '#bc4c00', cont: '#9a6700', opc: '#59636e', neutra: '#59636e' },
  },
  escuro: {
    pagina: '#0d1117', cartao: '#161b22', borda: '#3d444d', texto: '#e6edf3', mono: '#9198a1', mudo: '#9198a1', linha: '#8b949e', principal: '#4493f8',
    ok: '#3fb950', nao: '#f85149',
    partes: { inst: '#4493f8', proc: '#ab7df8', gate: '#f85149', eng: '#3fb950', ci: '#e3813f', cont: '#d29922', opc: '#9198a1', neutra: '#9198a1' },
  },
};

const L = 880;
const COLS = { L: { x: 16, w: 262 }, C: { x: 298, w: 284 }, R: { x: 602, w: 262 } };
const TOPO = 70;
const FOLGA = 28;
const PAD = 12;
const ALT_LINHA = 18;
const SANS = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif";
const MONO = "ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, monospace";
// largura média estimada de um carácter (px): de propósito por cima, para a recusa apanhar o que ficaria cortado
const LARGURA = { titulo: 8.2, texto: 7.0, mono: 7.3 };

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// um caminho comprido parte-se depois de uma «/»; nunca a meio de um nome
function partirMono(s, max) {
  if (s.length <= max) return [s];
  const corte = s.lastIndexOf('/', max - 1);
  if (corte <= 0) throw new Error(`«${s}» não cabe e não tem onde partir`);
  return [s.slice(0, corte + 1), ...partirMono(s.slice(corte + 1), max)];
}

function linhasDoCartao(c, larguraInterior) {
  const out = [];
  for (const [k, s] of c.linhas) {
    if (k === 'mono') { for (const p of partirMono(s, Math.floor(larguraInterior / LARGURA.mono))) out.push([k, p]); continue; }
    const larg = (k === 'linha-principal' || k === 'linha-opcional' ? 40 : 0) + s.length * LARGURA.texto;
    if (larg > larguraInterior) throw new Error(`cartão ${c.id}: «${s}» não cabe (${Math.round(larg)} > ${larguraInterior} px)`);
    out.push([k, s]);
  }
  if (c.titulo.length * LARGURA.titulo > larguraInterior) throw new Error(`cartão ${c.id}: o título «${c.titulo}» não cabe`);
  return out;
}

export function desenhar(fonte, nomeTema) {
  const t = TEMAS[nomeTema];
  const cartoes = fonte.cartoes.map((c) => {
    const col = COLS[c.col];
    const interior = col.w - 2 * PAD - 6;
    const linhas = linhasDoCartao(c, interior);
    const h = PAD + 20 + linhas.length * ALT_LINHA + PAD - 4;
    return { ...c, x: col.x, w: col.w, linhas, h };
  });
  // a altura de cada fila é a do cartão mais alto; os cartões de uma fila ficam centrados nela
  const filas = [...new Set(cartoes.map((c) => c.fila))].sort((a, b) => a - b);
  const altFila = new Map(filas.map((f) => [f, Math.max(...cartoes.filter((c) => c.fila === f).map((c) => c.h))]));
  let y = TOPO;
  const yFila = new Map();
  for (const f of filas) { yFila.set(f, y); y += altFila.get(f) + FOLGA; }
  const H = y - FOLGA + 16;
  for (const c of cartoes) c.y = yFila.get(c.fila) + (altFila.get(c.fila) - c.h) / 2;

  const s = [];
  s.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${L}" height="${H}" viewBox="0 0 ${L} ${H}" role="img" aria-labelledby="titulo descricao">`);
  s.push(`<title id="titulo">${esc(fonte.titulo)}</title>`);
  s.push(`<desc id="descricao">${esc(fonte.subtitulo)}</desc>`);
  s.push(`<defs><marker id="seta" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="${t.principal}"/></marker></defs>`);
  s.push(`<rect width="${L}" height="${H}" fill="${t.pagina}"/>`);
  s.push(`<text x="16" y="32" font-family="${esc(SANS)}" font-size="20" font-weight="700" fill="${t.texto}">${esc(fonte.titulo)}</text>`);
  s.push(`<text x="16" y="52" font-family="${esc(SANS)}" font-size="13" fill="${t.mudo}">${esc(fonte.subtitulo)}</text>`);

  // ligações de lado (por baixo dos cartões): do cartão de lado ao do centro da mesma fila
  const centro = new Map(cartoes.filter((c) => c.col === 'C').map((c) => [c.fila, c]));
  for (const c of cartoes) {
    const m = centro.get(c.fila);
    if (c.col === 'C' || c.ligacao === false || !m) continue;
    const yy = c.y + c.h / 2;
    const [x1, x2] = c.col === 'L' ? [c.x + c.w, m.x] : [m.x + m.w, c.x];
    s.push(`<line x1="${x1}" y1="${yy}" x2="${x2}" y2="${yy}" stroke="${t.linha}" stroke-width="2"${c.opcional ? ' stroke-dasharray="5 4"' : ''}/>`);
  }
  // o caminho de um ticket: setas grossas de cartão em cartão do centro, com o rótulo à direita da seta
  const meio = cartoes.filter((c) => c.col === 'C').sort((a, b) => a.fila - b.fila);
  for (let i = 0; i < meio.length - 1; i++) {
    const a = meio[i], b = meio[i + 1];
    const x = a.x + a.w / 2;
    s.push(`<line x1="${x}" y1="${a.y + a.h}" x2="${x}" y2="${b.y - 2}" stroke="${t.principal}" stroke-width="3" marker-end="url(#seta)"/>`);
    if (a.seta) s.push(`<text x="${x + 10}" y="${(a.y + a.h + b.y) / 2 + 4}" font-family="${esc(SANS)}" font-size="12" fill="${t.mudo}">${esc(a.seta)}</text>`);
  }
  for (const a of meio.filter((c) => c['seta-lado'])) {
    const d = cartoes.find((c) => c.col === 'R' && c.fila === a.fila);
    const yy = a.y + a.h / 2;
    s.push(`<line x1="${a.x + a.w}" y1="${yy}" x2="${d.x - 2}" y2="${yy}" stroke="${t.principal}" stroke-width="3" marker-end="url(#seta)"/>`);
  }

  for (const c of cartoes) {
    const cor = t.partes[c.parte];
    const tr = `stroke="${c.opcional ? t.linha : t.borda}" stroke-width="1.5"${c.opcional ? ' stroke-dasharray="5 4"' : ''}`;
    if (c.forma === 'hexagono') {
      const k = 14;
      s.push(`<polygon points="${c.x + k},${c.y} ${c.x + c.w - k},${c.y} ${c.x + c.w},${c.y + c.h / 2} ${c.x + c.w - k},${c.y + c.h} ${c.x + k},${c.y + c.h} ${c.x},${c.y + c.h / 2}" fill="${t.cartao}" stroke="${cor}" stroke-width="2"/>`);
    } else {
      const rx = c.forma === 'estadio' ? 22 : 8;
      s.push(`<rect x="${c.x}" y="${c.y}" width="${c.w}" height="${c.h}" rx="${rx}" fill="${t.cartao}" ${tr}/>`);
      if (c.forma === 'armazem') s.push(`<path d="M${c.x + 1} ${c.y + 12} Q${c.x + c.w / 2} ${c.y + 22} ${c.x + c.w - 1} ${c.y + 12}" fill="none" stroke="${t.borda}" stroke-width="1.5"/>`);
      if (c.forma !== 'estadio') s.push(`<rect x="${c.x}" y="${c.y + 8}" width="4" height="${c.h - 16}" rx="2" fill="${cor}"/>`);
    }
    const xt = c.x + PAD + (c.forma === 'hexagono' ? 8 : 6);
    let yt = c.y + PAD + 14 + (c.forma === 'armazem' ? 6 : 0);
    s.push(`<text x="${xt}" y="${yt}" font-family="${esc(SANS)}" font-size="14" font-weight="600" fill="${cor}">${esc(c.titulo)}</text>`);
    for (const [k, txt] of c.linhas) {
      yt += ALT_LINHA;
      if (k === 'linha-principal' || k === 'linha-opcional') {
        s.push(`<line x1="${xt}" y1="${yt - 4}" x2="${xt + 30}" y2="${yt - 4}" stroke="${k === 'linha-principal' ? t.principal : t.linha}" stroke-width="${k === 'linha-principal' ? 3 : 2}"${k === 'linha-opcional' ? ' stroke-dasharray="5 4"' : ''}/>`);
        s.push(`<text x="${xt + 40}" y="${yt}" font-family="${esc(SANS)}" font-size="13" fill="${t.texto}">${esc(txt)}</text>`);
        continue;
      }
      const [fam, tam, fill, peso] = k === 'mono' ? [MONO, 12, t.mono, ''] : k === 'ok' ? [SANS, 13, t.ok, ' font-weight="600"'] : k === 'nao' ? [SANS, 13, t.nao, ' font-weight="600"'] : k === 'mudo' ? [SANS, 13, t.mudo, ''] : [SANS, 13, t.texto, ''];
      s.push(`<text x="${xt}" y="${yt}" font-family="${esc(fam)}" font-size="${tam}" fill="${fill}"${peso}>${esc(txt)}</text>`);
    }
  }
  s.push('</svg>');
  return s.join('\n') + '\n';
}

export const lerFonte = (raiz = RAIZ) => JSON.parse(readFileSync(join(raiz, FONTE), 'utf8'));

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const verificar = process.argv.includes('--verificar');
  const fonte = lerFonte();
  let mudou = 0;
  for (const [tema, f] of Object.entries(SAIDAS)) {
    const svg = desenhar(fonte, tema);
    let atual = '';
    try { atual = readFileSync(join(RAIZ, f), 'utf8'); } catch { /* ainda não existe */ }
    if (atual === svg) continue;
    mudou++;
    if (verificar) console.error(`desenhar-diagrama: ${f} não é o que ${FONTE} gera; corra node scripts/desenhar-diagrama.mjs`);
    else { writeFileSync(join(RAIZ, f), svg); console.log(`desenhar-diagrama: escrito ${f}`); }
  }
  process.exitCode = verificar && mudou ? 1 : 0;
}
