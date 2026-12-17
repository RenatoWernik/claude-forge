// Leitura dos comandos Bash e PowerShell que o portão vê (porte de projeto-anterior, linhas 30–55, e do kit
// portao-global.mjs). Autónomo: a cópia em uso em .forge/hooks/portao/ não importa nada de fora da pasta.
import { isAbsolute, resolve } from 'node:path';

// Só conta um comando que de facto corre: o texto entre aspas, os here-strings do PowerShell e os corpos de heredoc do bash saem antes de
// procurar, e o comando tem de abrir um segmento (início, ou depois de ; & | && || { } ou nova linha). Lição de 2026-11-29: um Add-Content que
// gravava no checkpoint a frase «docker run ... <banco>» foi barrado (falso positivo); o corpus cobre a classe.
export const ASPAS = /"(?:[^"\\`]|\\.|`.)*"|'[^']*'/g;
// As leituras das aspas (#1). O ASPAS mistura as duas shells (a barra e a crase escapam): com uma crase dentro de aspas duplas, `echo "`date`" && git
// reset --hard && echo "x"`, a crase escapa a aspa que fecha e o texto engole o comando do meio, que nenhuma regra via. Lê-se também como o bash (a barra
// escapa; a crase é expansão e não escapa nada) e como o PowerShell (a crase escapa; a barra é literal), e cada regra barra se barrar numa das leituras
// (a união só aperta). Sem crase nem barra no comando, as três coincidem e lê-se uma vez.
export const ASPAS_BASH = /"(?:[^"\\]|\\.)*"|'[^']*'/g;
export const ASPAS_PS = /"(?:[^"`]|`.)*"|'[^']*'/g;
export const leituras = (cmd) => (/[`\\]/.test(String(cmd)) ? [ASPAS, ASPAS_BASH, ASPAS_PS] : [ASPAS]);
export const semBlocos = (cmd) => String(cmd)
  .replace(/@'[\s\S]*?'@|@"[\s\S]*?"@/g, ' ')                                   // here-strings do PowerShell
  .replace(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n\s*\2\s*(?=\n|$)/g, ' ');       // heredoc do bash
export const semTextos = (cmd, aspas = ASPAS) => semBlocos(cmd).replace(aspas, ' _ '); // texto entre aspas: fica um argumento (`git -C "x y" push`)

// Um comando embrulhado num interpretador (`cmd /c "…"`, `powershell -Command "…"`, `pwsh -c '…'`, `bash -c "…"`, `sh -c '…'`) ou numa sessão
// remota (`gh codespace ssh ... -- <cmd>`, `ssh ... <host> <cmd>`) corre de facto, mas o texto entre aspas sai antes de procurar: o interior também
// se procura, recursivamente (furos de 29/11 no projeto anterior; achado T22, num projeto anterior).
const EMBRULHO = /(?:^|[\s;&|(])(?:cmd(?:\.exe)?\s+\/[ck]|(?:powershell|pwsh)(?:\.exe)?(?:\s+-(?!c(?:ommand)?\b)\w+(?:\s+(?!-)[^\s"']+)?)*\s+-c(?:ommand)?|(?:ba|z)?sh(?:\.exe)?\s+-c)\s+("(?:[^"\\`]|\\.|`.)*"|'[^']*'|[^\s"'][^\n]*)/gi;
const SSH_COM_VALOR = /^-[46AaCfGgKkMNnqsTtVvXxYy]*[BbcDEeFIiJLlmOopQRSWw]$/;
const SSH_REDIR = /^(?:\d+|[*&])?(?:>>?|<)/;
const SSH_SO_OP = /^(?:\d+|[*&])?(?:>>?\|?|<<?<?|<>)$/;
const PROG_SSH = /^(?:.*[\\/])?ssh(?:\.exe)?$/i;
const PROG_GH = /^(?:.*[\\/])?gh(?:\.exe)?$/i;
const eSeparador = (c, i) => {
  const ch = c[i];
  if (ch === ';' || ch === '\n' || ch === '\r' || ch === '(' || ch === ')' || ch === '{' || ch === '}') return 1;
  if (ch === '&') return (i > 0 && (c[i - 1] === '>' || c[i - 1] === '<')) || c[i + 1] === '>' ? 0 : c[i + 1] === '&' ? 2 : 1;
  if (ch === '|') return i > 0 && c[i - 1] === '>' ? 0 : c[i + 1] === '|' ? 2 : 1;
  return 0;
};
function tokensDoSegmento(seg) {
  const toks = [];
  for (let i = 0; i < seg.length;) {
    while (i < seg.length && /\s/.test(seg[i])) i++;
    if (i >= seg.length) break;
    const ini = i;
    let puro = seg[i] === '"' || seg[i] === "'", aspa = puro ? seg[i] : '';
    while (i < seg.length && !/\s/.test(seg[i])) {
      if (seg[i] === "'" || seg[i] === '"') {
        const q = seg[i++];
        if (i - 1 !== ini) puro = false;
        while (i < seg.length && seg[i] !== q) {
          if (q === '"' && (seg[i] === '\\' || seg[i] === '`') && i + 1 < seg.length) i++;
          i++;
        }
        if (i < seg.length) { i++; if (puro && i < seg.length && !/\s/.test(seg[i])) puro = false; }
        else puro = false;
      } else { puro = false; i++; }
    }
    toks.push({ bruto: seg.slice(ini, i), ini, puro, aspa });
  }
  return toks;
}
function extrairRemotoSsh(cmd) {
  const s = semBlocos(String(cmd)), fora = [];
  for (let i = 0, ini = 0; i <= s.length; i++) {
    if (i < s.length && (s[i] === "'" || s[i] === '"')) {
      const q = s[i++];
      while (i < s.length && s[i] !== q) {
        if (q === '"' && (s[i] === '\\' || s[i] === '`') && i + 1 < s.length) i++;
        i++;
      }
      continue;
    }
    const sep = i === s.length ? 1 : eSeparador(s, i);
    if (!sep) continue;
    const seg = s.slice(ini, i);
    ini = i + sep;
    if (sep === 2) i++;
    const toks = tokensDoSegmento(seg);
    let k = 0;
    while (k < toks.length && (/^\w+=/.test(toks[k].bruto) || /^(?:env|command|nohup|time)$/i.test(toks[k].bruto))) k++;
    if (k >= toks.length) continue;
    const cmdNome = toks[k].bruto.replace(/^["']|["']$/g, '');
    const pegaComando = (aPartirDe) => {
      if (aPartirDe >= toks.length) return;
      const primeiro = toks[aPartirDe];
      let soRedirsDepois = true;
      for (let r = aPartirDe + 1; r < toks.length; r++) {
        if (!SSH_REDIR.test(toks[r].bruto)) { soRedirsDepois = false; break; }
        if (SSH_SO_OP.test(toks[r].bruto)) r++;
      }
      if (primeiro.puro && soRedirsDepois) {
        let texto = primeiro.bruto.slice(1, -1);
        if (primeiro.aspa === '"') texto = texto.replace(/\\"/g, '"').replace(/`"/g, '"');
        if (texto.trim()) fora.push(texto);
      } else {
        const texto = seg.slice(primeiro.ini).trim();
        if (texto) fora.push(texto);
      }
    };
    if (PROG_GH.test(cmdNome) && toks[k + 1] && /^(?:codespace|cs)$/i.test(toks[k + 1].bruto) && toks[k + 2] && /^ssh$/i.test(toks[k + 2].bruto)) {
      const dd = toks.findIndex((t, idx) => idx > k + 2 && t.bruto === '--');
      if (dd >= 0) {
        let j = dd + 1;
        while (j < toks.length) {
          const b = toks[j].bruto;
          if (b === '--') { j++; break; }
          if (SSH_COM_VALOR.test(b)) { j += 2; continue; }
          if (b.startsWith('-') && b !== '-') { j++; continue; }
          if (SSH_REDIR.test(b)) { j += SSH_SO_OP.test(b) ? 2 : 1; continue; }
          break;
        }
        pegaComando(j);
      }
    } else if (PROG_SSH.test(cmdNome)) {
      let j = k + 1, host = -1;
      while (j < toks.length) {
        const b = toks[j].bruto;
        if (b === '--') {
          j++;
          while (j < toks.length && SSH_REDIR.test(toks[j].bruto)) j += SSH_SO_OP.test(toks[j].bruto) ? 2 : 1;
          if (j < toks.length) host = j;
          break;
        }
        if (SSH_COM_VALOR.test(b)) { j += 2; continue; }
        if (b.startsWith('-') && b !== '-') { j++; continue; }
        if (SSH_REDIR.test(b)) { j += SSH_SO_OP.test(b) ? 2 : 1; continue; }
        host = j;
        break;
      }
      if (host >= 0) {
        let j2 = host + 1;
        while (j2 < toks.length && SSH_REDIR.test(toks[j2].bruto)) j2 += SSH_SO_OP.test(toks[j2].bruto) ? 2 : 1;
        pegaComando(j2);
      }
    }
  }
  return fora;
}
export function interiores(cmd, fundo = 0) {
  if (fundo > 3) return [];
  const fora = [];
  for (const m of String(cmd).matchAll(EMBRULHO)) {
    let s = m[1];
    if (/^["']/.test(s)) s = s.slice(1, -1);
    s = s.replace(/\\"/g, '"').replace(/`"/g, '"');
    fora.push(s, ...interiores(s, fundo + 1));
  }
  for (const s of extrairRemotoSsh(cmd)) {
    fora.push(s, ...interiores(s, fundo + 1));
  }
  return [...new Set(fora)];
}
// o comando e os interiores, sem textos, em cada leitura das aspas; os segmentos partem-se também em { } (`% { taskkill /IM x.exe }`, kit)
export const versoes = (cmd) => leituras(cmd).flatMap((a) => [cmd, ...interiores(cmd)].map((c) => semTextos(c, a)));
const parte = (c) => c.split(/&&|\|\||[;&|\n{}]/).map((s) => s.trim()).filter(Boolean);
export const segmentos = (cmd) => versoes(cmd).flatMap(parte);

export const GITP = String.raw`^git(?:\.exe)?(?:\s+-[Cc]\s+\S+)*\s+`;
export const GIT_PUSH = /^git(?:\.exe)?\s+(?:-[Cc]\s+\S+\s+)*push\b/i;
// lê os segmentos com o texto entre aspas colado ao que o rodeia (A3b): `git -C "a b"/repo push` é um push
export const eGitPush = (cmd) => leituras(cmd).some((a) => lerSegmentos(cmd, true, a).some(({ s }) => GIT_PUSH.test(s)));
export const noWin = (p) => p.replace(/^\/([a-z])\//i, '$1:/'); // /<letra>/x do git-bash → <letra>:/x

// Caminhos LITERAIS entre aspas (P08-ajustes, A3), só para as regras do push (opção `literais`): o texto entre aspas fica um marcador com o conteúdo
// guardado, e um `cd`/`-C` cujo argumento o tem resolve-se se o caminho não tem expansão ($, crase, %, glob * ? [, ou ~ no início); com expansão não se
// resolve (o portão não corre a shell) e o segmento fica `incerto`; o mesmo vale para um caminho sem aspas com expansão (`cd $REPO`, `-C ~/x`), que
// antes passava a ler o cwd. Um caminho absoluto conhecido depois de um incerto volta a saber onde corre. O `s` de cada segmento volta com `_` no lugar
// de cada texto, igual ao de segmentos(). A3b: o marcador fica colado ao que o rodeia, como a shell junta `"a b"/repo` numa só palavra (antes, com
// espaços à volta, `git -C "a b"/repo push` nem se via como push e `cd "$X"/sub` não se via como cd).
const MARCA = /\u0001(\d+)\u0001/g, EXPANDE = /[$`%*?[]|^~/;
const absoluto = (p) => isAbsolute(noWin(p));
function segmentosMarcados(cmd, textos, aspas) {
  const marca = (c) => semBlocos(c).replace(aspas, (m) => `\u0001${textos.push(m.slice(1, -1)) - 1}\u0001`);
  return [cmd, ...interiores(cmd)].map(marca).flatMap(parte);
}
const literal = (x, textos) => { const p = x.replace(MARCA, (_, i) => textos[i]); return EXPANDE.test(p) ? null : p; }; // null: não se resolve
export const CD = /^(?:cd|set-location|sl|pushd)\s+(?:-(?:literal)?path\s+)?(\S+)$/i;
// Um segmento numa leitura: s (cada texto entre aspas fica `_`), m (marcado), l (#1: cada texto literal no lugar das aspas, numa só palavra; o que tem
// expansão fica `_`), aspas(x) → { p } do argumento x com aspas (p null: não se resolve) ou null.
// `argumentos` (#1, deitar fora e merge em lote): marca e lê os textos literais (`l`), mas um caminho com aspas não se resolve (p null), como antes.
function lerSegmentos(cmd, literais, aspas = ASPAS, argumentos = false) {
  const textos = [], marca = literais || argumentos;
  const segs = marca ? segmentosMarcados(cmd, textos, aspas) : [cmd, ...interiores(cmd)].map((c) => semTextos(c, aspas)).flatMap(parte);
  const palavra = (_, i) => (EXPANDE.test(textos[i]) ? '_' : textos[i].replace(/\s/g, '\u0002'));
  return segs.map((m) => ({
    s: marca ? m.replace(MARCA, '_') : m, m, l: marca ? m.replace(MARCA, palavra) : m,
    aspas: (x) => (marca && x.includes('\u0001') ? { p: literais ? literal(x, textos) : null } : null),
  }));
}
// uma aspa que sobra depois de marcar é um texto entre aspas que não fechou nesta leitura: não se resolve (A3b)
const sobra = (x) => /["']/.test(x);

// Os `git push` de um comando, cada refspec com o diretório onde corre (-C, `cd`/`Set-Location` antes dele, `$w='…'` no mesmo comando; o que não se
// resolve usa o cwd): { dir, src, dst } (dst null: sem `:`). Um `git push` sem refspec dá { src: 'HEAD', semRefspec: true }. `--delete` não conta.
// Partilhado pela ranhura floor-guard e pela regra dos achados (P08-ajustes). Sem `literais`, um texto entre aspas fica `_`.
// Com `literais` (A3, A3b), todo o argumento do push (o `cd`/`-C`, o remoto, cada refspec) com aspas literais, inteiras ou em parte (`"a b"/repo`,
// `"lote-x~1":main`), lê-se como a forma sem aspas; com expansão na parte entre aspas marca o push `incerto: true` (o portão não corre a shell).
// O destino de um redirecionamento (`2> "$f"`) e o valor de `-o`/`--push-option` não são argumentos do push.
// #1: os push de todas as leituras das aspas, sem repetir.
export function pushesDoComando(cmd, cwd, { literais = false } = {}) {
  const vistos = new Set();
  return leituras(cmd).flatMap((a) => pushesNaLeitura(cmd, cwd, literais, a)).filter((p) => !vistos.has(JSON.stringify(p)) && vistos.add(JSON.stringify(p)));
}
function pushesNaLeitura(cmd, cwd, literais, leitura) {
  const vars = new Map();
  for (const m of semBlocos(cmd).matchAll(/\$(\w+)\s*=\s*(?:'([^']*)'|"([^"]*)")/g)) vars.set(m[1], m[2] ?? m[3]);
  const val = (x) => x.replace(/^\$\{?(\w+)\}?$/, (_, n) => vars.get(n) ?? x), real = (x) => x !== '_' && !x.startsWith('$');
  // o caminho de um argumento: { p } (p null: entre aspas com expansão) ou undefined (não se resolve; usa o diretório que já se sabia, como antes)
  const caminho = (x, aspas) => aspas(x) ?? (literais ? { p: EXPANDE.test(val(x)) ? null : val(x) } : real(val(x)) ? { p: val(x) } : undefined);
  let dir = cwd, incerto = false; const fora = [];
  for (const { m: marcado, aspas } of lerSegmentos(cmd, literais, leitura)) {
    if (literais && sobra(marcado) && /^(?:cd|set-location|sl|pushd)\s/i.test(marcado)) { incerto = true; continue; }
    const cd = marcado.match(CD);
    if (cd) {
      const c = caminho(cd[1], aspas);
      if (c?.p === null) incerto = true; else if (c) { dir = resolve(dir, noWin(c.p)); if (literais && absoluto(c.p)) incerto = false; }
      continue;
    }
    const m = marcado.match(/^git(?:\.exe)?((?:\s+-[Cc]\s+\S+)*)\s+push\b(.*)$/i);
    if (!m || /(?:^|\s)(?:-d|--delete)\b/.test(m[2])) continue;
    const arg = [...m[1].matchAll(/-C\s+(\S+)/g)].at(-1)?.[1];
    const c = arg && caminho(arg, aspas), onde = c?.p ? resolve(dir, noWin(c.p)) : dir;
    const args = [], toks = m[2].trim().split(/\s+/).filter(Boolean);
    let expande = literais && sobra(marcado);
    for (let i = 0; i < toks.length; i++) {
      const t = toks[i];
      if (/^(?:\d|\*)?>>?$|^(?:-o|--push-option)$/.test(t)) { i++; continue; } // o destino do redirecionamento ou o valor da opção vem a seguir
      if (t.startsWith('-') || /^(?:\d|\*)?>/.test(t)) continue;
      const q = aspas(t);
      if (q?.p === null) expande = true; else args.push(q ? q.p : t);
    }
    const duvida = literais && (c?.p === null || expande || (incerto && !(c?.p && absoluto(c.p)))) ? { incerto: true } : {};
    const [, ...specs] = args; // o primeiro é o remoto
    if (!specs.length) { fora.push({ dir: onde, src: 'HEAD', dst: null, semRefspec: true, ...duvida }); continue; } // `git push` solto: empurra o ramo atual
    for (const sp of specs) {
      const [a, b] = sp.replace(/^\+/, '').split(':');
      if (a) fora.push({ dir: onde, src: a, dst: b ?? null, ...duvida });
    }
  }
  return fora;
}

// Cada segmento com o diretório onde corre: o cwd, um `cd`/`Set-Location`/`pushd` antes dele no mesmo comando, ou o último `-C` do git.
// Um caminho entre aspas fica `_` e não se resolve: usa o diretório que já se sabia e marca o segmento `incerto` (desse `cd` em diante, ou só no `-C`).
// Com `literais` (A3, só as regras do push), um caminho literal entre aspas resolve-se; só o que tem expansão fica `incerto`.
// #1: em todas as leituras das aspas (cada uma parte do cwd), ou só na pedida (`aspas`). Com `literais` ou `argumentos`, cada segmento traz também `l`
// (os textos literais no lugar das aspas) e uma aspa que sobra (texto por fechar nessa leitura) deixa o diretório incerto, como no push (A3b); com
// `argumentos` (deitar fora, merge em lote), um caminho com aspas continua por resolver (incerto), como antes (d58a457).
export function comDiretorio(cmd, cwd, { literais = false, argumentos = false, semAspasCru = false, aspas: leitura } = {}) {
  return (leitura ? [leitura] : leituras(cmd)).flatMap((a) => comDiretorioNaLeitura(cmd, cwd, literais, argumentos, semAspasCru, a));
}
// semAspasCru (merge em lote): um caminho sem aspas lê-se como antes (cru), mesmo com expansão; só o que tem aspas segue a regra dos literais
function comDiretorioNaLeitura(cmd, cwd, literais, argumentos, semAspasCru, leitura) {
  let dir = cwd, incerto = false;
  const caminho = (x, aspas) => aspas(x) ?? { p: literais && !semAspasCru ? (EXPANDE.test(x) ? null : x) : x === '_' ? null : x };
  const marca = literais || argumentos;
  return lerSegmentos(cmd, literais, leitura, argumentos).flatMap(({ s, m, l, aspas }) => {
    if (marca && sobra(m) && /^(?:cd|set-location|sl|pushd)\s/i.test(m)) { incerto = true; return []; }
    const cd = m.match(CD);
    if (cd) {
      const { p } = caminho(cd[1], aspas);
      if (p === null) incerto = true; else { dir = resolve(dir, noWin(p)); if (literais && absoluto(p)) incerto = false; }
      return [];
    }
    const arg = [...(m.match(/^git(?:\.exe)?((?:\s+-[Cc]\s+\S+)*)/i)?.[1] ?? '').matchAll(/-C\s+(\S+)/g)].at(-1)?.[1];
    const p = arg === undefined ? undefined : caminho(arg, aspas).p;
    const sobrou = marca && sobra(m) && /^git\b/i.test(m);
    return [{ s, l, dir: p ? resolve(dir, noWin(p)) : dir, incerto: sobrou || p === null || (incerto && !(literais && p && absoluto(p))) }];
  });
}
