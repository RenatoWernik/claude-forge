#!/usr/bin/env node
// Formulário visual numa página local (P23): a alternativa ao Artifact com base de dados para os agentes que não o têm
// (perfil do responsável: perguntas.modo = "formulario", perguntas.formulario.outros_agentes = "pagina-local").
//
//   node forge/formularios/pagina-local.mjs --perguntas <perguntas.json> --respostas <respostas.json> [--porta <n>] [--uma-vez]
//
// Serve as perguntas em http://127.0.0.1:<porta>/ (porta 0 = uma livre, escrita no stdout) e grava as respostas no ficheiro de
// --respostas, fixado no arranque (nunca vem do pedido). Cada envio substitui o anterior (vale o último). --uma-vez: sai 0
// depois do primeiro envio gravado.
// Só escuta em 127.0.0.1, sem opção de host: a página nunca fica visível na rede. Também recusa um Host que não seja o da
// própria página (DNS rebinding), um POST de outra origem e um corpo acima de 64 KiB.
// Formato das perguntas: { titulo, perguntas: [{ id, titulo, contexto?, imagem? (data:image/...), opcoes: [{ id, texto, o_que_muda? }],
//   recomendacao? (id de uma opção), porque?, origem? }] }. Respostas: { formulario, enviado_em, respostas: { <id>: { opcao, nota } } }.
// Saída: 0 (--uma-vez, gravado); 1 erro ao gravar ou a escutar; 2 uso errado ou perguntas inválidas.
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ehPrincipal } from '../principal.mjs';

export const HOST = '127.0.0.1';
const LIMITE = 64 * 1024;
const ID = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const IMAGEM = /^data:image\/(?:png|jpeg|gif|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/;

export class ErroFormulario extends Error {}

const texto = (v, onde, obrigatorio = false) => {
  if (v === undefined && !obrigatorio) return;
  if (typeof v !== 'string' || !v.trim()) throw new ErroFormulario(`${onde}: tem de ser um texto não vazio`);
};

export function validarPerguntas(f) {
  if (!f || typeof f !== 'object') throw new ErroFormulario('o ficheiro de perguntas tem de ser um objeto JSON');
  texto(f.titulo, 'titulo', true);
  if (!Array.isArray(f.perguntas) || !f.perguntas.length) throw new ErroFormulario('perguntas: uma lista com pelo menos uma pergunta');
  const ids = new Set();
  for (const [i, p] of f.perguntas.entries()) {
    const onde = `perguntas[${i}]`;
    if (!ID.test(p?.id ?? '') || ids.has(p.id)) throw new ErroFormulario(`${onde}.id: minúsculas, dígitos, _ e -, único`);
    ids.add(p.id);
    texto(p.titulo, `${onde}.titulo`, true);
    for (const k of ['contexto', 'porque', 'origem']) texto(p[k], `${onde}.${k}`);
    if (p.imagem !== undefined && !IMAGEM.test(p.imagem)) throw new ErroFormulario(`${onde}.imagem: só data:image/...;base64 (embutida)`);
    if (!Array.isArray(p.opcoes) || !p.opcoes.length) throw new ErroFormulario(`${onde}.opcoes: pelo menos uma opção`);
    const opcoes = new Set();
    for (const [k, o] of p.opcoes.entries()) {
      if (!ID.test(o?.id ?? '') || opcoes.has(o.id)) throw new ErroFormulario(`${onde}.opcoes[${k}].id: minúsculas, dígitos, _ e -, único`);
      opcoes.add(o.id);
      texto(o.texto, `${onde}.opcoes[${k}].texto`, true);
      texto(o.o_que_muda, `${onde}.opcoes[${k}].o_que_muda`);
    }
    if (p.recomendacao !== undefined && !opcoes.has(p.recomendacao)) throw new ErroFormulario(`${onde}.recomendacao: tem de ser o id de uma opção`);
  }
  return f;
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const ESTILO = `:root{--fundo:#fafaf7;--texto:#1d1d1b;--suave:#5c5c57;--linha:#d9d9d2;--realce:#1f5fbf}
@media (prefers-color-scheme:dark){:root{--fundo:#161615;--texto:#ececea;--suave:#a6a6a0;--linha:#3a3a37;--realce:#7fb0ff}}
body{margin:0;background:var(--fundo);color:var(--texto);font:16px/1.5 system-ui,sans-serif}
main{max-width:46rem;margin:0 auto;padding:1.5rem 1rem 4rem}
fieldset{border:1px solid var(--linha);border-radius:.5rem;margin:0 0 1.5rem;padding:1rem}
legend{font-weight:600;padding:0 .25rem}.suave{color:var(--suave)}img{max-width:100%}
label{display:block;padding:.5rem 0;min-height:44px}textarea{width:100%;box-sizing:border-box;min-height:4rem}
:focus-visible{outline:3px solid var(--realce);outline-offset:2px}button{font:inherit;padding:.75rem 1.5rem;min-height:44px}`;
const pagina = (titulo, corpo) =>
  `<!doctype html><html lang="pt"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(titulo)}</title><style>${ESTILO}</style></head><body><main>${corpo}</main></body></html>`;

export function paginaHtml(f) {
  const perguntas = f.perguntas.map((p) => {
    const opcoes = p.opcoes.map((o) =>
      `<label><input type="radio" name="r.${p.id}" value="${o.id}"> ${esc(o.texto)}${o.id === p.recomendacao ? ' <strong>(recomendada)</strong>' : ''}${o.o_que_muda ? `<br><span class="suave">${esc(o.o_que_muda)}</span>` : ''}</label>`).join('');
    return `<fieldset><legend>${esc(p.titulo)}</legend>${p.contexto ? `<p>${esc(p.contexto)}</p>` : ''}${p.imagem ? `<img src="${p.imagem}" alt="">` : ''}${opcoes}`
      + `${p.porque ? `<p class="suave">Porquê: ${esc(p.porque)}</p>` : ''}${p.origem ? `<p class="suave">Origem: ${esc(p.origem)}</p>` : ''}`
      + `<label>Nota (opcional)<textarea name="n.${p.id}"></textarea></label></fieldset>`;
  }).join('');
  return pagina(f.titulo, `<h1>${esc(f.titulo)}</h1><form method="post" action="/respostas">${perguntas}<button type="submit">Enviar respostas</button></form>`);
}

// corpo urlencoded → { <id>: { opcao, nota } }; uma opção ou um campo desconhecido é erro (nunca se grava o que a página não pediu)
export function lerRespostas(f, corpo) {
  const porId = new Map(f.perguntas.map((p) => [p.id, new Set(p.opcoes.map((o) => o.id))]));
  const respostas = Object.fromEntries(f.perguntas.map((p) => [p.id, { opcao: null, nota: '' }]));
  for (const [k, v] of new URLSearchParams(corpo)) {
    const m = k.match(/^([rn])\.(.+)$/);
    if (!m || !porId.has(m[2])) throw new ErroFormulario(`campo desconhecido: ${k}`);
    if (m[1] === 'r') {
      if (!porId.get(m[2]).has(v)) throw new ErroFormulario(`opção desconhecida em ${m[2]}`);
      respostas[m[2]].opcao = v;
    } else respostas[m[2]].nota = v;
  }
  return respostas;
}

function gravar(ficheiro, dados) {
  mkdirSync(dirname(ficheiro), { recursive: true });
  const tmp = `${ficheiro}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(dados, null, 2) + '\n');
  renameSync(tmp, ficheiro); // de uma vez: quem lê nunca vê meio ficheiro
}

// → Promise<{ servidor, url }>. aoGravar(dados) corre depois de cada envio gravado.
export function servir({ formulario, ficheiroRespostas, porta = 0, aoGravar = () => {} }) {
  validarPerguntas(formulario);
  const html = paginaHtml(formulario);
  const ficheiro = resolve(ficheiroRespostas);
  const servidor = createServer((pedido, resposta) => {
    const p = servidor.address().port;
    const enviar = (codigo, corpo) => {
      resposta.writeHead(codigo, {
        'content-type': 'text/html; charset=utf-8',
        'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'self'",
        'x-content-type-options': 'nosniff',
      });
      resposta.end(corpo);
    };
    if (![`${HOST}:${p}`, `localhost:${p}`].includes(pedido.headers.host)) return enviar(403, pagina('Recusado', '<p>Host desconhecido.</p>'));
    if (pedido.method === 'GET' && pedido.url === '/') return enviar(200, html);
    if (pedido.method !== 'POST' || pedido.url !== '/respostas') return enviar(404, pagina('Não encontrado', '<p>Não encontrado.</p>'));
    const origem = pedido.headers.origin;
    if (origem !== undefined && ![`http://${HOST}:${p}`, `http://localhost:${p}`].includes(origem)) return enviar(403, pagina('Recusado', '<p>Origem desconhecida.</p>'));
    const partes = [];
    let tamanho = 0;
    pedido.on('data', (c) => {
      tamanho += c.length;
      if (tamanho > LIMITE) {
        enviar(413, pagina('Demasiado grande', '<p>O envio passa de 64 KiB.</p>'));
        pedido.destroy();
      } else partes.push(c);
    });
    pedido.on('end', () => {
      if (tamanho > LIMITE) return;
      let dados;
      try {
        dados = { formulario: formulario.titulo, enviado_em: new Date().toISOString(), respostas: lerRespostas(formulario, Buffer.concat(partes).toString('utf8')) };
      } catch (e) {
        if (!(e instanceof ErroFormulario)) throw e;
        return enviar(400, pagina('Envio inválido', `<p>${esc(e.message)}</p>`));
      }
      try {
        gravar(ficheiro, dados);
      } catch (e) {
        return enviar(500, pagina('Erro', `<p>Não consegui gravar as respostas (${esc(e.code ?? e.message)}).</p>`));
      }
      resposta.once('finish', () => aoGravar(dados));
      enviar(200, pagina('Respostas gravadas', '<h1>Respostas gravadas</h1><p>Pode fechar esta página.</p>'));
    });
  });
  return new Promise((ok, falha) => {
    servidor.once('error', falha);
    servidor.listen(porta, HOST, () => ok({ servidor, url: `http://${HOST}:${servidor.address().port}/` }));
  });
}

const USO = 'uso: pagina-local.mjs --perguntas <perguntas.json> --respostas <respostas.json> [--porta <n>] [--uma-vez]\n';

export async function main(argv, { escrever = (t) => process.stdout.write(t), erro = (t) => process.stderr.write(t) } = {}) {
  const o = { porta: 0, umaVez: false };
  for (let i = 0; i < argv.length; i++) {
    const [a, v] = [argv[i], argv[i + 1]];
    if (a === '--perguntas' && v) (o.perguntas = v), i++;
    else if (a === '--respostas' && v) (o.respostas = v), i++;
    else if (a === '--porta' && /^\d{1,5}$/.test(v ?? '') && Number(v) <= 65535) (o.porta = Number(v)), i++;
    else if (a === '--uma-vez') o.umaVez = true;
    else {
      erro(`${USO}argumento desconhecido ou sem valor: ${a} (a página só escuta em ${HOST}; não há opção de host)\n`);
      return 2;
    }
  }
  if (!o.perguntas || !o.respostas) {
    erro(USO);
    return 2;
  }
  let formulario;
  try {
    formulario = validarPerguntas(JSON.parse(readFileSync(o.perguntas, 'utf8').replace(/^﻿/, '')));
  } catch (e) {
    erro(`pagina-local: perguntas inválidas (${e.message})\n`);
    return 2;
  }
  return new Promise((fim) => {
    let servidor;
    servir({
      formulario,
      ficheiroRespostas: o.respostas,
      porta: o.porta,
      aoGravar: () => {
        escrever(`pagina-local: respostas gravadas em ${resolve(o.respostas)}\n`);
        if (!o.umaVez) return;
        servidor.close(() => fim(0));
        servidor.closeIdleConnections();
      },
    }).then(
      (s) => {
        servidor = s.servidor;
        escrever(`pagina-local: ${s.url} (respostas em ${resolve(o.respostas)})\n`);
      },
      (e) => {
        erro(`pagina-local: não consegui escutar em ${HOST} (${e.code ?? e.message})\n`);
        fim(1);
      },
    );
  });
}

if (ehPrincipal(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
