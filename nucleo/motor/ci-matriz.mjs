#!/usr/bin/env node
// Matriz da CI (pacote P13; porta do ci-matriz.mjs do projeto anterior em versão anterior, #509): lê o manifesto das suítes (forge.config.json → manifesto.suites) e devolve
// as unidades que o GitHub Actions corre, uma por job, no runner da variável FORGE_RUNNER (ADR-0007). Cada unidade sai com o MESMO comando do manifesto,
// passado para Linux. Uma unidade com `so_local: "<motivo>"` fica de fora da matriz (nunca se apaga: o motivo aparece no resumo e continua a correr no
// PC). Um comando que não se sabe passar para Linux falha alto, em vez de correr outra coisa.
//   node forge/motor/ci-matriz.mjs [--unidades a,b] [--raiz <dir>]   # imprime o JSON; no Actions escreve também em $GITHUB_OUTPUT (matriz=, fora=)
// Campos de CI do manifesto (todos opcionais), por unidade: so_local, ci_fatias (parte a unidade em várias, só na CI: cada fatia troca os alvos `tests/…`
// do comando), ci_limite_s (limite próprio na CI), ci_runner (o runner só desta unidade; vazio = o do workflow), ci_excluir (ficheiros dos globs que
// saem da CI, com o motivo em ci_excluir_motivo; correm no PC como complemento, mv-ci.mjs), ci_preparar (nomes de `ci_preparacoes`, que o job corre
// antes do comando). No topo do manifesto: ci_preparacoes ({ nome: comando bash }: a instalação que a stack pede, ex.: dependências, um banco de testes).
// Os segredos de teste de cada job são os nomes de `ambiente.variaveis_sinteticas` do perfil de stack: o workflow gera um valor aleatório em cada job.
// (P13b, porta do projeto anterior #632) `--alvos '{"ficheiros":[…]}'`: em vez de (ou além de) unidades do manifesto, corre os ficheiros de teste que o implementador
// escolheu (testes-ci.mjs). Cada alvo (caminho a partir da raiz, com `::<id>` opcional fora das unidades `node-test`) pertence à 1.ª unidade do manifesto
// que o contém (a DONA): as `node-test` pelos seus `ficheiros`; as outras só se declaram `ci_alvos: { ficheiros: [globs], comando: […"{alvos}"…] | "… {alvos}",
// relativo_a?: "<pasta>" }` (o comando que corre só os ficheiros pedidos; `relativo_a` sai do início de cada alvo). Um job `alvos-<dona>` por dona, com o
// ambiente, a preparação, o runner e o limite dela, e o campo `alvos` (a lista a partir da raiz, que o workflow imprime numa linha `forge-alvos: …`).
// O input é texto de quem dispara: cada alvo casa uma forma fechada e nunca chega ao shell sem passar por aspas(). Só biblioteca padrão.
import { appendFileSync, existsSync, globSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lerConfig, lerJson } from '../config.mjs';
import { perfisDoProjeto, uniao } from '../perfis-stack.mjs';
import { ehPrincipal } from '../principal.mjs';

const aspas = (t) => (/^[A-Za-z0-9_@%+=:,./-]+$/.test(t) ? t : `'${t.replaceAll("'", `'\\''`)}'`);
export const NODE_TEST = ['node', '--test', '--test-reporter=tap']; // o comando de uma unidade `node-test` (o executor corre os mesmos ficheiros)

// um comando de texto escrito para o cmd.exe só passa pelas traduções do perfil (`ci_traducoes`: [{ de: "<regex>", para: "<texto com $1…>", barras?: true }],
// P19a, ADR-0020: o lançador local de uma ferramenta é da stack); `barras` passa os `\` dos grupos a `/`. O que sobrar do cmd.exe falha alto.
export function paraLinux(comando, traducoes = []) {
  if (Array.isArray(comando)) return comando.map(aspas).join(' ');
  let c = comando;
  for (const t of traducoes) {
    c = c.replace(new RegExp(t.de), (...m) => t.para.replace(/\$(\d)/g, (_, i) => {
      const v = typeof m[+i] === 'string' ? m[+i] : '';
      return t.barras ? v.replaceAll('\\', '/') : v;
    }));
  }
  if (/cd \/d|\.cmd\b|[A-Za-z]:\\|\\\\/.test(c)) throw new Error(`ci-matriz: não sei passar para Linux: ${comando}`);
  return c;
}

// os ficheiros (relativos à raiz, com `/`) que os globs apanham
export const ficheirosDeGlobs = (raiz, globs) => [...new Set(globs.flatMap((g) => globSync(g, { cwd: raiz }).map((f) => f.replaceAll('\\', '/'))))].sort();

// o manifesto, o mapa e os segredos sintéticos dos perfis de stack de um projeto (os instalados em forge/perfis/<perfil>/, pelo carregador único;
// sem nenhum, nenhuns): as variáveis sintéticas e as traduções de todos, pela ordem da configuração
export function lerProjeto(raiz) {
  const config = lerConfig(raiz), manifesto = lerJson(join(raiz, config.manifesto.suites), 'manifesto das suítes');
  const fMapa = join(raiz, config.manifesto.mapa), perfis = perfisDoProjeto(raiz, { config });
  return { config, manifesto, mapa: existsSync(fMapa) ? lerJson(fMapa, 'mapa das suítes') : {}, perfis,
    sinteticas: uniao(perfis, (p) => p.ambiente?.variaveis_sinteticas), traducoes: perfis.flatMap((p) => p.perfil.ci_traducoes ?? []) };
}

// o comando da unidade como lista ou texto; `node-test` = os ficheiros dos globs
const comandoDe = (s, raiz) => (s.tipo === 'node-test' ? [...NODE_TEST, ...ficheirosDeGlobs(raiz, s.ficheiros ?? [])] : s.comando);

// o job de uma unidade (ou de uma fatia, ou dos alvos de uma dona): o ambiente, a preparação e o runner são os da unidade `s`
function jobDe(manifesto, s, nome, comando, sinteticas, extra = {}, traducoes = []) {
  const preparacoes = manifesto.ci_preparacoes ?? {};
  const env = Object.fromEntries(Object.entries({ ...manifesto.env, ...s.env }).filter(([, v]) => v !== '@real')); // «@real» = o valor do processo: o runner já o tem
  delete env.HOME; delete env.USERPROFILE; // o executor local dá a cada unidade um home próprio; no runner fica o dele
  const desconhecidas = (s.ci_preparar ?? []).filter((n) => typeof preparacoes[n] !== 'string');
  if (desconhecidas.length) throw new Error(`ci-matriz: ${s.nome}: ci_preparar pede ${desconhecidas.join(', ')}, que não está em ci_preparacoes`);
  return {
    nome,
    grupo: s.grupo ?? 'scripts',
    formato: s.tipo === 'node-test' ? 'tap' : s.formato ?? 'codigo',
    cmd: paraLinux(comando, traducoes),
    ...(s.pasta && s.pasta !== '.' && { pasta: s.pasta }), // P19c-2: o cwd da suíte (working-directory do passo no workflow)
    env: Object.entries(env).map(([k, v]) => `${k}=${v}`).join('\n'),
    preparar: (s.ci_preparar ?? []).map((n) => preparacoes[n]).join('\n'),
    sinteticas: sinteticas.join(' '),
    runner: s.ci_runner ?? '',
    timeout: Math.ceil((s.ci_limite_s ?? s.limite_s ?? 240) / 60) + 10, // o limite do manifesto mais a preparação
    ...extra,
  };
}

// ---- alvos (P13b, projeto anterior #632) ----
export const PREFIXO_ALVOS = 'alvos-';
const ALVO = /^(?:\w[\w.-]*\/)*\w[\w.-]*(?:::[\w.[\]@=,+-]+)*$/; // nenhum pedaço começa por «-» ou «.» (nunca uma opção nem «..»)
const ficheiroDe = (alvo) => alvo.split('::')[0];

// os alvos de `alvos.ficheiros` agrupados pela dona: [{ dona, alvos }] pela ordem do manifesto. Um alvo mal formado, sem dona, de uma unidade só local ou
// de um `ci_excluir` (correria saltado no Linux e dava verde sem ter corrido) falha alto, com a causa
export function donasDosAlvos(manifesto, alvos, raiz = '.') {
  const pedidos = alvos?.ficheiros ?? [];
  if (!Array.isArray(pedidos) || !pedidos.length) throw new Error('ci-matriz: nenhum alvo em --alvos (esperado {"ficheiros": ["<caminho de um teste>", …]})');
  const cache = new Map();
  const ficheirosDa = (s) => {
    if (!cache.has(s.nome)) cache.set(s.nome, new Set(ficheirosDeGlobs(raiz, s.tipo === 'node-test' ? s.ficheiros ?? [] : s.ci_alvos?.ficheiros ?? [])));
    return cache.get(s.nome);
  };
  const porDona = new Map();
  for (const t of pedidos) {
    if (typeof t !== 'string' || !ALVO.test(t) || t.split('/').includes('..')) throw new Error(`ci-matriz: alvo inválido (um caminho a partir da raiz, com ::<id> opcional): ${t}`);
    const f = ficheiroDe(t), dona = manifesto.suites.find((s) => (s.tipo === 'node-test' || s.ci_alvos) && ficheirosDa(s).has(f));
    if (!dona) throw new Error(`ci-matriz: alvo sem unidade dona: ${t} (nenhuma unidade node-test o tem nos ficheiros, nem nenhuma outra nos ci_alvos.ficheiros)`);
    if (dona.so_local) throw new Error(`ci-matriz: o alvo ${t} é da unidade ${dona.nome}, que só corre no PC (${dona.so_local})`);
    if (dona.ci_excluir?.includes(f.split('/').pop())) throw new Error(`ci-matriz: o alvo ${t} está no ci_excluir de ${dona.nome}: só corre no PC (${dona.ci_excluir_motivo ?? 'só Windows'})`);
    if (dona.tipo === 'node-test' && t.includes('::')) throw new Error(`ci-matriz: alvo ${t}: ::<id> não se aplica a uma unidade node-test (${dona.nome})`);
    if (!porDona.has(dona)) porDona.set(dona, []);
    if (!porDona.get(dona).includes(t)) porDona.get(dona).push(t);
  }
  return manifesto.suites.filter((s) => porDona.has(s)).map((dona) => ({ dona, alvos: porDona.get(dona) }));
}

// o comando da dona que corre só os alvos
export function comandoDosAlvos(dona, alvos) {
  if (dona.tipo === 'node-test') return [...NODE_TEST, ...alvos];
  const { comando, relativo_a: base } = dona.ci_alvos;
  const rel = alvos.map((t) => {
    if (!base) return t;
    const p = `${base.replace(/\/$/, '')}/`;
    if (!t.startsWith(p)) throw new Error(`ci-matriz: o alvo ${t} não está em ${p} (ci_alvos.relativo_a de ${dona.nome})`);
    return t.slice(p.length);
  });
  if (Array.isArray(comando)) {
    if (comando.filter((x) => x === '{alvos}').length !== 1) throw new Error(`ci-matriz: ${dona.nome}: ci_alvos.comando tem de ter um elemento "{alvos}"`);
    return comando.flatMap((x) => (x === '{alvos}' ? rel : [x]));
  }
  if (typeof comando !== 'string' || comando.split('{alvos}').length !== 2) throw new Error(`ci-matriz: ${dona.nome}: ci_alvos.comando tem de ter um "{alvos}"`);
  return comando.replace('{alvos}', rel.map(aspas).join(' '));
}

export function jobsDeAlvos(manifesto, alvos, { raiz = '.', sinteticas = [], traducoes = [] } = {}) {
  return donasDosAlvos(manifesto, alvos, raiz).map(({ dona, alvos: lista }) => {
    const nome = `${PREFIXO_ALVOS}${dona.nome}`;
    if (manifesto.suites.some((s) => s.nome === nome)) throw new Error(`ci-matriz: o job dos alvos ${nome} tem o nome de uma unidade do manifesto`);
    return jobDe(manifesto, dona, nome, comandoDosAlvos(dona, lista), sinteticas, { alvos: lista.join(' ') }, traducoes);
  });
}

export function matriz(manifesto, { unidades = null, alvos = null, raiz = '.', sinteticas = [], traducoes = [] } = {}) {
  const todas = manifesto.suites;
  const dosAlvos = alvos ? jobsDeAlvos(manifesto, alvos, { raiz, sinteticas, traducoes }) : [];
  if (alvos && !unidades) return { incluir: dosAlvos, fora: [] }; // só alvos: nenhuma unidade do manifesto
  if (unidades) {
    const desconhecidas = unidades.filter((u) => !todas.some((s) => s.nome === u));
    if (desconhecidas.length) throw new Error(`ci-matriz: unidades desconhecidas: ${desconhecidas.join(', ')}`);
  }
  const incluir = [], fora = [];
  for (const s of todas) {
    if (unidades && !unidades.includes(s.nome)) continue;
    if (s.so_local) { fora.push({ nome: s.nome, motivo: s.so_local }); continue; }
    let comando = comandoDe(s, raiz);
    if (s.ci_excluir?.length && Array.isArray(comando)) {
      // os globs expandem-se aqui para tirar os ficheiros que só correm no PC (o complemento do mv-ci.mjs corre-os lá)
      const globs = s.tipo === 'node-test' ? [] : comando.filter((t) => t.includes('*'));
      const ficheiros = (s.tipo === 'node-test' ? comando.slice(NODE_TEST.length) : ficheirosDeGlobs(raiz, globs)).filter((f) => !s.ci_excluir.includes(basename(f)));
      fora.push({ nome: `${s.nome}#ficheiros`, motivo: `${s.ci_excluir_motivo ?? 'só Windows'}: ${s.ci_excluir.join(', ')}` });
      comando = [...(s.tipo === 'node-test' ? NODE_TEST : comando.filter((t) => !t.includes('*'))), ...ficheiros];
    }
    // ci_fatias: parte a unidade em várias (só na CI; o executor local mantém a unidade inteira). Cada fatia troca os argumentos `tests/…` do comando.
    const fatias = Array.isArray(comando) && s.ci_fatias?.length
      ? s.ci_fatias.map((f, i) => {
          const k = comando.findIndex((t) => t.startsWith('tests/'));
          if (k < 0) throw new Error(`ci-matriz: ${s.nome}: ci_fatias sem nenhum alvo tests/… no comando`);
          return { nome: `${s.nome}.${i + 1}`, comando: [...comando.slice(0, k), ...f, ...comando.slice(k).filter((t) => !t.startsWith('tests/'))] };
        })
      : [{ nome: s.nome, comando }];
    for (const fatia of fatias) incluir.push(jobDe(manifesto, s, fatia.nome, fatia.comando, sinteticas, {}, traducoes));
  }
  return { incluir: [...incluir, ...dosAlvos], fora };
}

// o texto do input `alvos` (o do workflow): vazio ou `{}` = nenhum alvo (`{}` é o pedido só de unidades do testes-ci, que leva sempre o input)
export const lerAlvos = (texto) => { const t = (texto ?? '').trim(); return t && t !== '{}' ? JSON.parse(t) : null; };

if (ehPrincipal(import.meta.url)) {
  const arg = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
  const raiz = resolve(arg('--raiz') ?? join(dirname(fileURLToPath(import.meta.url)), '..', '..'));
  const lista = (arg('--unidades') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  let m;
  try { const p = lerProjeto(raiz); m = matriz(p.manifesto, { unidades: lista.length ? lista : null, alvos: lerAlvos(arg('--alvos')), raiz, sinteticas: p.sinteticas, traducoes: p.traducoes }); } catch (e) { console.error(e.message); process.exit(2); }
  if (!m.incluir.length) { console.error('ci-matriz: nenhuma unidade selecionada'); process.exit(2); }
  const saida = process.env.GITHUB_OUTPUT;
  if (saida) appendFileSync(saida, `matriz=${JSON.stringify(m.incluir)}\nfora=${JSON.stringify(m.fora)}\n`);
  else console.log(JSON.stringify(m, null, 1));
  console.error(`ci-matriz: ${m.incluir.length} unidades, ${m.fora.length} fora da CI`);
}
