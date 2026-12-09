// floor-guard do portão do Forge (P08): porte da secção 10 de ads:tools/hooks/portao-poteto.mjs (88dadca5, linhas 366–590), tal e qual salvo os
// caminhos e da pasta dos prompts, que vem do campo `prompts` do forge.config.json (no ADS, uma pasta fixa do SC). A CLI está em nucleo/motor/floor-guard.mjs;
// a ranhura `floor-guard` do motor (portao.mjs) chama avaliaFloorGuard sobre os commits por enviar de cada git push.
// Autónomo: só importa da própria pasta e de node: (a cópia em uso do portão fica sozinha em .forge/hooks/portao/).
import { pushesDoComando } from './comandos.mjs';
import { compila, fasquiasDoProjeto } from './fasquias.mjs';
import { dentroDeRepositorio, existeRef, git, topoDe } from './git.mjs';

const semAcentos = (x) => String(x).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); // ads:tools/hooks/portao-poteto.mjs:178

// 10. floor-guard (#553; método da Lauren Tan: cada achado que nenhuma checagem apanhou vira uma checagem). Um commit que BAIXA UMA FASQUIA em vez de cumpri-la passava o portão: o `fix` que toca num
//    teste cumpre a regra 3, e o diff do #509 trouxe um `test.skip` com a nota «por rever» (acessibilidade real, escondida), o 1f9b2efd alargou uma lista de pacotes esperados, o ee86fcfc trocou o máximo
//    pela mediana, o cfb91f64 baixou um contador de 10 para 3 (os três legítimos e revistos: a checagem não os proíbe, obriga-os a dizerem que foram revistos). Cada commit por enviar (git push) e cada ticket
//    que o merge-verificado junta a um lote é lido pelo diff, linha a linha, e leva uma de seis regras: LIMIAR (um número que afrouxa: teto que sobe, piso que desce), AFROUXA (a medida amaciada: o assert com
//    limiar perde para uma mediana, média, retry ou tolerância), ALLOWLIST (lista de exceções que cresce), SALTO (skip, only, e os saltos da stack), SUPRESSAO (os comentários que calam o linter ou os tipos)
//    e NAO_CORREU («não corrido», «ausente no ambiente» na mensagem ou na evidência). Só conta a linha NOVA do commit (uma linha movida de sítio sai igual dos dois lados) e só em ficheiros onde a fasquia vive
//    (testes, manifestos e configurações de teste; a supressão vale em todo o código). A saída é uma linha no corpo do commit, `Limiar-revisto: #<issue> <motivo, ≥ 10 letras>`: o achado continua listado (o
//    merge-verificado imprime-o), só deixa de barrar. Um commit já enviado não se reescreve: um commit posterior do mesmo intervalo aprova-o com `aprova=<sha, ≥ 7 hex>` no trailer.
//    Direção de um número: o operador da linha (`< 500`, `>= 3`, toBeLessThan…) vale mais do que as palavras da linha (timeout, limite, máximo; mínimo, cobertura, piso), que valem mais do que o nome da atribuição que o
//    git põe no cabeçalho do hunk (COBERTURA_MINIMA = …); um número cuja direção nenhum diz fica em `incertos` (o replay conta-os) e nunca barra. «Não correu» é falha: uma verificação que não arrancou
//    (ENOENT, saída 2/126/127/9009, «not recognized», módulo em falta) classifica-se `nao-correu` (forge/motor/floor-guard.mjs --corre -- <comando>); um diff que não se leu bloqueia o push.
//    Limites assumidos: um teste APAGADO, um assert removido sem substituto e a resolução de conflitos de um merge não se veem; a regra AFROUXA e a ALLOWLIST são heurísticas (o trailer é a válvula).
// P19b (ADR-0020): o que é ficheiro de código, de teste e de configuração de testes, e os marcadores de salto e de supressão, vêm de uma base
// neutra (fasquias.mjs) mais o campo `fasquias` dos perfis instalados (opcoes.fasquias). As exceções também (`salto_permitido`: o salto que só
// delimita o âmbito de um teste, decisão do orquestrador #553 de 06/12; `supressao_de_estilo`: a supressão que não cala nenhum defeito).
// eTeste, eConfigTeste e as regras recebem F, as expressões compiladas.
const eTeste = (f, F) => F.codigo.test(f) && F.teste.test(f);
const eConfigTeste = (f, F) => F.config_teste.test(f);
// A lista de pendentes do verificador agnóstico (scripts/verificar-agnostico.mjs) só encolhe: uma entrada nova, ou com mais linhas admitidas, é uma
// lista de exceções que cresce. Uma entrada por linha (a forma canónica que o verificador exige); o ficheiro criado no commit é a linha de base.
const LISTA_QUE_SO_ENCOLHE = /(?:^|\/)scripts\/agnostico-pendentes\.json$/;
const ENTRADA = /"ficheiro"\s*:\s*"([^"]+)"\s*,\s*"termo"\s*:\s*"([^"]+)"\s*,\s*"n"\s*:\s*(\d+)/;
const NAO_CORREU = /\b(?:n[ãa]o corrid[oa]s?|n[ãa]o correu|n[ãa]o chegou a correr|ausente no ambiente|not run|did not run|could not run)\b/i;
const NUM = /(?<![\w.])\d[\d_]*(?:\.\d+)?/g;
const COMENTARIO = /^\s*(?:#|\/\/|\*|\/\*)/;
// o que amacia a medida: agregar (mediana, média, percentil), repetir (retry) ou tolerar (approx, atol). Numa linha de assert a tolerância não conta: `== approx(x)` e `toBeCloseTo` apertam uma desigualdade tantas vezes como a afrouxam (3 falsos positivos no replay)
const SOFT = /\b(?:median|mediana|mean|average|avg|percentile|quantile|p9[059]|retries|retry|rerun)\b|\bstatistics\.\w+/;
const SOFT_FORA_DE_ASSERT = /\b(?:approx|atol|rtol|abs_tol|rel_tol|toBeCloseTo)\b/;
const softDe = (s) => SOFT.exec(s) ?? (/\b(?:assert|expect)\b/.test(s) ? null : SOFT_FORA_DE_ASSERT.exec(s));
const ASSERT_COM_LIMIAR = /\b(?:assert|expect)\b.*(?:(?<![=\-<>!])[<>]=?\s*-?\d|toBe(?:Less|Greater)Than)/;
const OP_MAX = /[\w)\]]\s*<=?\s*-?\d|\.lt\(|\.lte\(|toBeLessThan(?:OrEqual)?\(/;
const OP_MIN = /[\w)\]]\s*>=?\s*-?\d|toBeGreaterThan(?:OrEqual)?\(/;
const PALAVRAS_MAX = new Set(['timeout', 'limite', 'limit', 'max', 'maximo', 'maxima', 'teto', 'deadline', 'duracao', 'latencia', 'orcamento', 'budget', 'ms', 'seg', 'segundos']);
const PALAVRAS_MIN = new Set(['min', 'minimo', 'minima', 'minimos', 'minimum', 'cobertura', 'coverage', 'piso', 'floor']);
const PALAVRAS_EXCECAO = new Set(['allow', 'allowed', 'allowlist', 'whitelist', 'permit', 'permitido', 'permitidos', 'permitidas', 'excecao', 'excecoes', 'exceptions', 'ignore', 'ignored', 'ignorado',
  'ignorados', 'ignorar', 'isento', 'isentos', 'conhecido', 'conhecidos', 'conhecida', 'conhecidas', 'aceite', 'aceites', 'tolerancia', 'tolerance', 'pacotes']);
const palavras = (s) => semAcentos(s).replace(/([a-z])([A-Z])/g, '$1 $2').split(/[^a-z]+/i).map((p) => p.toLowerCase()).filter(Boolean);
// o texto entre aspas não é código: um `skip` ou um `< 500` num exemplo ou numa mensagem não conta
const semTextosDe = (s) => s.replace(/(["'`])(?:\\.|(?!\1).)*?\1/g, '""');
// uma supressão com a razão ao lado (`-- porquê`, `(motivo)`) já tem a justificação à vista no diff; sem ela, só o trailer a absolve
const RAZAO_AO_LADO = /(?:--|—|–|\s-\s|\(|;|#).{0,30}?[A-Za-zÀ-ÿ]{4,}/;
// #6: o desvio da checagem das janelas escondidas (um processo que abre uma consola) é um marcador do Forge, não de uma stack
const JANELA_VISIVEL = /\bjanela-visivel-ok\s*:/;
// Cada marcador julga-se por si, do início dele até ao seguinte: um segundo marcador na linha não é a razão do primeiro, nem a supressão de estilo
// (`supressao_de_estilo` do perfil: 36 de 389 commits da semana a traziam, replay) absolve outro marcador ao lado
const comSupressaoSemRazao = (linha, F) => {
  const t = semTextosDe(linha), ms = [...t.matchAll(new RegExp(F.supressao.source, 'g'))];
  return ms.some((m, i) => { const seg = t.slice(m.index, ms[i + 1]?.index ?? t.length); return !RAZAO_AO_LADO.test(seg.slice(m[0].length)) && !F.supressao_de_estilo.test(seg); });
};
const norm = (s) => s.replace(/\s+/g, ' ').trim();
// #590: as pastas de prompts decidem o que o produto escreve (no ADS, o Estratega v2 decidia preços e entrou num lote sem um revisor o ler). As pastas vêm do
// campo `prompts` do forge.config.json (globs relativos, p. ex. `app/prompts/**`; vazio = a regra PROMPT desligada). Uma pasta evals/ dentro delas é a avaliação
// do prompt, não o prompt; um teste de avaliação é um ficheiro de teste numa pasta evals/ ou com o nome de avaliação do perfil (`avaliacao_prompt`). O teste do serviço que usa o prompt não o avalia.
// Um glob: `**` qualquer coisa (também /), `*` e `?` dentro de um segmento. A base é o que vem antes do primeiro curinga (até à última /).
const globRe = (g) => new RegExp('^' + g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\/?|\*|\?/g, (m) => (m === '?' ? '[^/]' : m === '*' ? '[^/]*' : '.*')) + '$');
const baseDe = (g) => { const i = g.search(/[*?[]/); const s = i < 0 ? g : g.slice(0, i); return s.slice(0, s.lastIndexOf('/') + 1); };
const pastasDePrompts = (globs = []) => globs.map((g) => ({ re: globRe(g), base: baseDe(g) }));
const baseDoPrompt = (f, pastas) => pastas.find((p) => p.re.test(f))?.base;
const eAvaliacaoDePrompt = (f, pastas, F) => pastas.some((p) => p.re.test(f) && /\/evals?\//.test(f.slice(p.base.length))) || (eTeste(f, F) && (F.avaliacao_prompt.test(f) || /(?:^|\/)evals?\//.test(f)));
const eDoPrompt = (f, pastas, F) => baseDoPrompt(f, pastas) !== undefined && !eAvaliacaoDePrompt(f, pastas, F);
// #616: uma avaliação só absolve o prompt que avalia: a que está na pasta dele (<base><prompt>/…/evals/) ou a de um teste cujo caminho nomeia o prompt
// (test_prompt_estratega_preco → estratega). Uma avaliação de OUTRO prompt não absolve. Um ficheiro solto na base (sem pasta de prompt)
// aceita qualquer avaliação.
const chaveDoPrompt = (f, base) => (f.startsWith(base) ? /^([^/]+)\//.exec(f.slice(base.length))?.[1] ?? null : null);
const avaliaOPrompt = (avaliacao, prompt, pastas) => {
  const base = baseDoPrompt(prompt, pastas) ?? '', chave = chaveDoPrompt(prompt, base);
  if (!chave) return true;
  if (avaliacao.startsWith(`${base}${chave}/`)) return true;
  return new RegExp(`(?<![a-z0-9])${chave.toLowerCase().replace(/[^a-z0-9]+/g, '_')}(?![a-z0-9])`).test(avaliacao.toLowerCase().replace(/[^a-z0-9]+/g, '_'));
};
const forma = (s) => norm(s.replace(NUM, '#'));
const numeros = (s) => [...s.matchAll(NUM)].map((m) => Number(m[0].replace(/_/g, '')));
const nomeDoHunk = (cab) => /^\s*(?:(?:async|export|const|let|var|def|function|class)\s+)*(\w+)/.exec(cab)?.[1] ?? '';

// O diff unificado de UM commit em ficheiros → hunks → linhas {t: '+'|'-'|' ', s}. Não confia nas contagens do cabeçalho: um diff cortado dá o que já se leu. Texto que não é texto não se lê.
export function lerDiff(diff, comApagados = false) {
  if (typeof diff !== 'string') throw new Error('floor-guard: o diff não se leu (não é texto)');
  const ficheiros = []; let f = null, h = null, m;
  for (const l of diff.split(/\r?\n/)) {
    if (l.startsWith('diff --git ')) { f = { nome: /^diff --git a\/.* b\/(.*)$/.exec(l)?.[1] ?? '', hunks: [] }; ficheiros.push(f); h = null; continue; }
    if (!f) continue;
    if (!h && l === '--- /dev/null') { f.criado = true; continue; }
    if (!h && (m = /^\+\+\+ (?:b\/)?(.*)$/.exec(l))) { if (m[1] === '/dev/null') f.apagado = true; else f.nome = m[1]; continue; }
    if ((m = /^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@ ?(.*)$/.exec(l))) { h = { cab: m[1], linhas: [] }; f.hunks.push(h); continue; }
    if (h && (l === '' || ' +-'.includes(l[0]))) h.linhas.push({ t: l === '' ? ' ' : l[0], s: l.slice(1) });
  }
  return comApagados ? ficheiros : ficheiros.filter((x) => !x.apagado);
}

export function trailerRevisto(mensagem, nome = 'Limiar-revisto') {
  const m = new RegExp(`^${nome}:[ \\t]*#(\\d+)[ \\t]+(\\S.{8,}?)[ \\t]*$`, 'im').exec(String(mensagem));
  return m ? { issue: Number(m[1]), motivo: m[2], aprova: [...m[2].matchAll(/\baprova=([0-9a-f]{7,40})\b/gi)].map((x) => x[1].toLowerCase()) } : null;
}

// A direção do número que mudou, lida só à sua volta: da última fronteira (vírgula, ponto e vírgula, chaveta, parêntese reto, ==, !=, &&, ||, and, or) até ele. As aspas não contam para os operadores
// (a máscara tem as strings em branco), mas contam para as palavras (a chave "limite_s" é uma string). Sem pistas à volta, vale o nome da atribuição no cabeçalho do hunk.
const FRONTEIRA = /,|;|\{|\[|==|!=|&&|\|\||\band\b|\bor\b/g;
const mascaraDe = (s) => s.replace(/(["'`])(?:\\.|(?!\1).)*?\1/g, (m) => m[0] + ' '.repeat(m.length - 2) + m[0]);
function direcaoDe(linha, mascara, p, cab) {
  let i0 = 0, ultima = '';
  for (const m of mascara.slice(0, p).matchAll(FRONTEIRA)) { i0 = m.index + m[0].length; ultima = m[0]; }
  if (/^[=!]=$/.test(ultima) || /\b(?:toBe|toEqual|toStrictEqual|toHaveCount|assertEqual|equal)\(\s*$/.test(mascara.slice(i0, p))) return null; // um valor esperado (igualdade) não é um limiar
  const crua = linha.slice(i0, p + 1), local = mascara.slice(i0, p + 1), op = [OP_MAX.test(local), OP_MIN.test(local)];
  if (op[0] !== op[1]) return op[0] ? 'max' : 'min';
  const dePalavras = (s) => { const q = palavras(s), max = q.some((x) => PALAVRAS_MAX.has(x)) || /\w_s\b/.test(s), min = q.some((x) => PALAVRAS_MIN.has(x)) || /fail[_-]?under/i.test(s); return max === min ? null : max ? 'max' : 'min'; };
  return dePalavras(crua) ?? dePalavras(nomeDoHunk(cab));
}

// As linhas NOVAS de cada ficheiro: um `+` cujo texto também sai (`-`) noutro sítio do mesmo commit é uma linha movida, não uma fasquia nova
function marcaNovas(ficheiros) {
  const tiradas = new Map();
  for (const f of ficheiros) for (const h of f.hunks) for (const l of h.linhas) if (l.t === '-') tiradas.set(norm(l.s), (tiradas.get(norm(l.s)) ?? 0) + 1);
  for (const f of ficheiros) for (const h of f.hunks) for (const l of h.linhas) {
    if (l.t !== '+') continue;
    const k = norm(l.s), n = tiradas.get(k) ?? 0;
    l.nova = !k || n === 0;
    if (k && n > 0) tiradas.set(k, n - 1);
  }
}

// um bloco de alterações = uma sequência contínua de linhas `-`/`+` entre linhas de contexto
const blocosDe = (h) => {
  const blocos = []; let b = null;
  for (const l of h.linhas) { if (l.t === ' ') { b = null; continue; } if (!b) blocos.push((b = { rem: [], add: [] })); (l.t === '-' ? b.rem : b.add).push(l.s); }
  return blocos;
};

export function analisaCommit({ mensagem = '', diff }, { prompts = [], fasquias = [] } = {}) {
  const pastas = pastasDePrompts(prompts), F = compila(fasquias);
  const todos = lerDiff(diff, true), ficheiros = todos.filter((f) => !f.apagado), achados = [], incertos = [];
  marcaNovas(ficheiros);
  const avaliacoes = ficheiros.filter((f) => eAvaliacaoDePrompt(f.nome, pastas, F)).map((f) => f.nome), tocaAvaliacao = (prompt) => avaliacoes.some((a) => avaliaOPrompt(a, prompt, pastas));
  // #616: o texto «reposto» só conta dentro dos prompts: uma linha tirada do prompt e colada em docs/ já não está lá
  const ficouNoCommit = new Set(ficheiros.filter((f) => eDoPrompt(f.nome, pastas, F)).flatMap((f) => f.hunks.flatMap((h) => h.linhas.filter((l) => l.t === '+').map((l) => norm(l.s)))));
  const acha = (regra, ficheiro, linha, motivo) => { if (!achados.some((a) => a.regra === regra && a.ficheiro === ficheiro && a.linha === norm(linha))) achados.push({ regra, ficheiro, linha: norm(linha), motivo }); };
  const MOTIVO_PROMPT = 'o prompt mudou sem registo de revisão nem teste de avaliação DESSE prompt no commit: uma linha `Prompt-revisto: #<issue> <quem leu, como>` no corpo, ou um teste de avaliação do mesmo prompt (pasta evals/, ou o nome de avaliação do perfil)';
  for (const { nome } of todos.filter((f) => f.apagado && eDoPrompt(f.nome, pastas, F))) if (!tocaAvaliacao(nome)) acha('PROMPT', nome, '(ficheiro do prompt apagado)', MOTIVO_PROMPT); // #616: apagar um prompt também é mudá-lo
  for (const { nome, hunks, criado } of ficheiros) {
    const teste = eTeste(nome, F), config = eConfigTeste(nome, F), codigo = F.codigo.test(nome), evidencia = /^specs\/[^/]+\/evidencia\/.*\.md$/.test(nome); // a prosa da evidência; a saída crua de um teste («3 did not run» de um executor) não é uma declaração
    if (eDoPrompt(nome, pastas, F) && !tocaAvaliacao(nome)) { // #590: a primeira linha que muda (nova, ou tirada e não reposta noutro sítio do commit); sem teste de avaliação do prompt, só o trailer Prompt-revisto absolve
      const muda = hunks.flatMap((h) => h.linhas).find((l) => (l.t === '+' ? l.nova : l.t === '-' && !ficouNoCommit.has(norm(l.s))) && norm(l.s));
      if (muda) acha('PROMPT', nome, muda.s, MOTIVO_PROMPT);
    }
    if (LISTA_QUE_SO_ENCOLHE.test(nome) && !criado) { // P19b: uma entrada nova, ou com mais linhas admitidas, que a mesma entrada tirada no commit
      const linhas = hunks.flatMap((h) => h.linhas), chave = (m) => `${m[1]}\0${m[2]}`;
      const antes = new Map(linhas.filter((l) => l.t === '-').map((l) => ENTRADA.exec(l.s)).filter(Boolean).map((m) => [chave(m), Number(m[3])]));
      for (const l of linhas) {
        const m = l.t === '+' && ENTRADA.exec(l.s), a = m ? antes.get(chave(m)) ?? 0 : 0;
        if (m && Number(m[3]) > a) acha('ALLOWLIST', nome, l.s, `a lista de pendentes do verificador agnóstico cresceu: ${m[1]} ${m[2]} de ${a} para ${m[3]} linha(s) admitida(s); a lista só encolhe`);
      }
    }
    for (const h of hunks) {
      for (const l of h.linhas) {
        if (l.t !== '+' || !l.nova) continue;
        if (codigo && comSupressaoSemRazao(l.s, F)) acha('SUPRESSAO', nome, l.s, 'comentário que cala uma checagem (um marcador de supressão do linter ou dos tipos)');
        // #6: o desvio da checagem das janelas traz sempre o motivo, por isso a razão ao lado não o absolve: cada um novo é uma fasquia que cresce
        else if (codigo && JANELA_VISIVEL.test(semTextosDe(l.s))) acha('SUPRESSAO', nome, l.s, 'desvio da checagem das janelas escondidas (um processo que abre uma consola): só com Limiar-revisto');
        if (teste && F.salto.test(semTextosDe(l.s)) && !F.salto_permitido.test(semTextosDe(l.s))) acha('SALTO', nome, l.s, 'teste saltado, esperado a falhar ou isolado: não corre, logo não prova');
        if (config && F.salto_config.test(l.s)) acha('SALTO', nome, l.s, 'a configuração deixa de correr testes (--deselect, --ignore, -k not, --passWithNoTests…)');
        if (evidencia && NAO_CORREU.test(l.s)) acha('NAO_CORREU', nome, l.s, 'a evidência diz que uma verificação não correu: não correu conta como falha');
      }
      if (!teste && !config) continue;
      const blocos = blocosDe(h);
      for (const { rem, add } of blocos) {
        for (const r of rem) {
          if (COMENTARIO.test(r) || /\b(?:for|while)\s*\(/.test(r)) continue;
          const a = add.find((x) => forma(x) === forma(r) && x !== r);
          if (a) {
            const antes = numeros(r), depois = numeros(a), pos = [...a.matchAll(NUM)].map((m) => m.index), mascara = mascaraDe(a);
            let incerto = false, afrouxou = false;
            for (let k = 0; k < antes.length && !afrouxou; k++) {
              if (antes[k] === depois[k] || !/\d/.test(mascara[pos[k]])) continue; // igual, ou o número está dentro de um texto
              const dir = direcaoDe(a, mascara, pos[k], h.cab);
              if (!dir) incerto = true;
              else if (dir === 'max' ? depois[k] > antes[k] : depois[k] < antes[k]) { afrouxou = true; acha('LIMIAR', nome, a, `limiar afrouxado: ${dir === 'max' ? 'o teto subiu' : 'o piso desceu'} de ${antes[k]} para ${depois[k]}`); }
            }
            if (incerto && !afrouxou) incertos.push({ ficheiro: nome, linha: norm(a) });
          }
        }
        if (!teste) continue;
        for (const a of add) { // lista de exceções que cresce: a mesma atribuição com mais elementos, ou uma linha nova dentro da lista
          const nomeA = /^\s*([A-Za-z_]\w*)\s*[:=]/.exec(a)?.[1], nomeLista = /^\s*([A-Za-z_]\w*)\s*=\s*[\[{(]/.exec(h.cab)?.[1];
          const r = nomeA ? rem.find((x) => /^\s*([A-Za-z_]\w*)\s*[:=]/.exec(x)?.[1] === nomeA) : undefined;
          const excecao = (n) => n && palavras(n).some((p) => PALAVRAS_EXCECAO.has(p));
          if (r !== undefined && excecao(nomeA)) {
            const antes = new Set(r.match(/\w+/g)), depois = new Set(a.match(/\w+/g));
            if ([...antes].every((x) => depois.has(x)) && depois.size > antes.size) acha('ALLOWLIST', nome, a, `a lista de exceções ${nomeA} cresceu: o que era recusado passa a ser aceite`);
          } else if (!rem.length && excecao(nomeLista) && !COMENTARIO.test(a) && /\w/.test(a)) acha('ALLOWLIST', nome, a, `a lista de exceções ${nomeLista} ganhou um elemento: o que era recusado passa a ser aceite`);
        }
      }
      const tirouAssert = h.linhas.find((l) => l.t === '-' && ASSERT_COM_LIMIAR.test(l.s));
      const tiradas = h.linhas.filter((l) => l.t === '-').map((l) => l.s).join('\n'); // a palavra tem de ser NOVA no hunk: um approx que já lá estava não amacia nada
      const amacia = tirouAssert && h.linhas.find((l) => { const m = l.t === '+' && l.nova && softDe(l.s); return m && !tiradas.includes(m[0]); });
      if (teste && amacia) acha('AFROUXA', nome, amacia.s, `a medida foi amaciada (mediana, média, retry, tolerância…) onde um assert com limiar foi removido: «${norm(tirouAssert.s).slice(0, 80)}»`);
    }
  }
  for (const l of String(mensagem).split(/\r?\n/)) if (!/^(?:Limiar|Prompt)-revisto:/i.test(l) && NAO_CORREU.test(l)) acha('NAO_CORREU', '(mensagem do commit)', l, 'a mensagem diz que uma verificação não correu: não correu conta como falha');
  return { achados, incertos, revisto: trailerRevisto(mensagem), revistoPrompt: trailerRevisto(mensagem, 'Prompt-revisto') };
}

// commits: [{sha, mensagem, diff}]. Barra o commit com achados que nem traz o trailer válido nem é aprovado (`aprova=<sha>`) por outro trailer do intervalo; devolve também os revistos (ficam à vista).
export function avaliaFloorGuard(commits, opcoes) {
  const lidos = commits.map((c) => ({ ...c, ...analisaCommit(c, opcoes) }));
  const barrados = [], revistos = [];
  // cada tipo de achado tem o seu trailer: Limiar-revisto absolve as fasquias, Prompt-revisto (#590) absolve o prompt; um não absolve o outro
  for (const [chave, serDoTipo] of [['revisto', (a) => a.regra !== 'PROMPT'], ['revistoPrompt', (a) => a.regra === 'PROMPT']]) {
    const aprovados = lidos.flatMap((c) => (c[chave] ? c[chave].aprova.map((p) => ({ p, por: c })) : []));
    for (const c of lidos) {
      const achados = c.achados.filter(serDoTipo);
      if (!achados.length) continue;
      const por = c[chave] ? c : aprovados.find((x) => c.sha.toLowerCase().startsWith(x.p))?.por;
      (por ? revistos : barrados).push({ sha: c.sha, assunto: String(c.mensagem).split(/\r?\n/)[0], achados, ...(por ? { issue: por[chave].issue, motivo: por[chave].motivo } : {}) });
    }
  }
  return { barrados, revistos, incertos: lidos.flatMap((c) => c.incertos.map((i) => ({ sha: c.sha, ...i }))) };
}
export const barradosFloorGuard = (commits, opcoes) => avaliaFloorGuard(commits, opcoes).barrados;

// Os commits (sha, mensagem, diff) que `git log -p <revisões>` lista, TODOS (P08-ajustes, A4: o `--max-count=300` do ADS lia só os 300 mais recentes e
// um commit mais antigo do intervalo passava sem ser lido). Não ler é um erro, nunca «sem achados»: o git que falha (estado ≠ 0, r.error, timeout,
// maxBuffer estourado) e um intervalo com mais de LIMITE_COMMITS commits lançam. `g` é o git (dir, ...args) → resultado do spawnSync (injetável).
export const LIMITE_COMMITS = 2000;
const falhaDoGit = (r) => String(r.error?.message ?? (r.stderr || `saída ${r.status}`)).trim().split('\n')[0];
export class MuitosCommits extends Error {
  constructor(total, revisoes) {
    const revs = revisoes.join(' ');
    super(`floor-guard: ${total} commits por ler em «git log ${revs}», acima do limite de ${LIMITE_COMMITS}; não li nenhum (não correu conta como falha). `
      + `Envie por pedaços de até ${LIMITE_COMMITS} commits: o commit da linha ${LIMITE_COMMITS} (ou de uma anterior) de \`git rev-list --reverse --topo-order --no-merges ${revs}\` `
      + 'primeiro, com `git push origin <commit>:refs/heads/<ramo>`, e repita até o resto caber.'); // refs/heads/: um commit para um ramo que o remoto ainda não tem
    Object.assign(this, { total, limite: LIMITE_COMMITS });
  }
}
export function lerCommits(top, revisoes, g = git) {
  const r = g(top, 'log', '-p', '--no-merges', '--no-color', '--no-ext-diff', '-U3', `--max-count=${LIMITE_COMMITS + 1}`, '--format=%x01%H%x02%B%x03', ...revisoes);
  if (r.error || r.status !== 0) throw new Error(`floor-guard: não consegui ler os commits (${falhaDoGit(r)}); não correu, e não correu conta como falha`);
  const commits = r.stdout.split('\x01').filter(Boolean).map((c) => { const [sha, resto] = c.split('\x02'), [mensagem, ...diff] = resto.split('\x03'); return { sha, mensagem, diff: diff.join('\x03') }; });
  if (commits.length > LIMITE_COMMITS) { // só aqui se conta o total, para a mensagem dizer quantos são
    const n = g(top, 'rev-list', '--count', '--no-merges', ...revisoes);
    throw new MuitosCommits(n.status === 0 && !n.error ? Number(n.stdout.trim()) : `mais de ${LIMITE_COMMITS}`, revisoes);
  }
  return commits;
}
export const commitsDe = (top, ...revisoes) => lerCommits(top, revisoes);

export function relatorioFloorGuard({ barrados, revistos }) {
  const linhas = (xs) => xs.flatMap((c) => [`  ${c.sha.slice(0, 7)} «${c.assunto}»${c.issue ? ` (revisto #${c.issue}: ${c.motivo})` : ''}`, ...c.achados.slice(0, 8).map((a) => `    [${a.regra}] ${a.ficheiro}: ${a.linha.slice(0, 160)}\n      → ${a.motivo}`)]);
  return { barrados: linhas(barrados).join('\n'), revistos: linhas(revistos).join('\n') };
}
export const MSG_FLOOR_GUARD = (texto) => `floor-guard (#553): estes commits baixam uma fasquia (limiar afrouxado, teste saltado, supressão, medida amaciada, lista de exceções que cresce, «não correu»):\n${texto}\n`
  + 'Prompt (as pastas do campo prompts do forge.config.json, #590): uma linha `Prompt-revisto: #<issue> <quem leu e como, ≥ 10 letras>` no corpo, ou um teste de avaliação do prompt (pasta evals/, ou o nome de avaliação do perfil) no mesmo commit. '
  + 'Se é legítimo (medido, revisto), diga-o no commit: uma linha `Limiar-revisto: #<issue> <porquê, medido onde>` no corpo (git commit --amend; um commit já enviado é aprovado por um commit novo com `aprova=<sha>` no trailer). '
  + 'O achado continua listado nas revisões; o trailer só deixa de o barrar. Se não é, cumpra a fasquia em vez de a baixar. Uma verificação que não correu (ferramenta ausente, saída 2) conta como falha: `node forge/motor/floor-guard.mjs --corre -- <comando>`.';

// «não correu» é falha: o veredito de uma verificação a partir do que o processo devolveu (spawnSync: status, error, signal, stdout, stderr)
const FERRAMENTA_AUSENTE = /command not found|is not recognized|não é reconhecido|nao e reconhecido|no such file or directory|no module named|modulenotfounderror|cannot find module|\bENOENT\b|não foi encontrado/i;
export function classificaVerificacao({ status, error, signal, stdout = '', stderr = '' }) {
  const nao = (motivo) => ({ veredito: 'nao-correu', motivo: `não correu: ${motivo}; uma verificação que não correu conta como falha (#553)` });
  if (error) return nao(`a ferramenta não arrancou (${error.code ?? error.message})`);
  if (status === null || status === undefined) return nao(`o processo foi morto (${signal ?? 'sem código de saída'})`);
  if (status === 0) return { veredito: 'limpo' };
  if ([2, 126, 127, 9009].includes(status)) return nao(`saiu com ${status} (erro de uso ou ferramenta ausente)`);
  if (FERRAMENTA_AUSENTE.test(`${stderr}\n${stdout}`)) return nao('a ferramenta ou o módulo não existe no ambiente');
  return { veredito: 'falhou', motivo: `a verificação correu e saiu com ${status}` };
}

// A ranhura `floor-guard` do motor do portão (P07, emenda 1): no `git push`, os commits por enviar (`<fonte> --not --remotes`, como o decide do ADS) de
// cada refspec do comando, no repositório onde corre (o cwd, um `cd` antes dele ou o `-C`). A fonte é o `src` do refspec (`HEAD` sem refspec; P08-ajustes:
// antes era sempre a HEAD, e `git push origin <commit>:<ramo>`, a saída para mais de 2000 commits, lia a HEAD inteira). Uma fonte que não é uma ref
// (uma variável sem aspas, um padrão) lê a HEAD, como antes: esse push não leva nada que o git resolva. Ilegível = barrado: o git
// que falha lança e o motor barra (`bloqueiaEmErro`). Não se aplica: um diretório fora de um repositório git (nenhum `.git` num antepassado) e um
// repositório ainda sem commits (a HEAD não existe). Um `-C`/`cd`, o remoto ou um refspec com aspas LITERAIS (inteiras ou em parte) lê-se como a forma
// sem aspas (A3, A3b); com expansão na parte entre aspas ($, crase, %, ~ no início, glob) não se sabe onde corre nem o que envia: lança (barra) e pede
// a forma literal, como o deitar fora com aspas (d58a457).
export const CAMINHO_INCERTO = 'o diretório, o remoto ou um refspec deste git push vem de um texto entre aspas com expansão ($, crase, %, $(…), ~ no início ou glob) e o portão não corre a shell para o resolver; '
  + 'escreva-o literal (p. ex. git -C "<pasta com espaços>/repo" push, cd "<caminho>" antes do push, ou git push origin "<ramo>:<destino>")';
export const REGRA = {
  nome: 'floor-guard',
  testaTudo: (cmd, ctx) => {
    const lidos = new Set(), textos = [], todos = pushesDoComando(cmd, ctx.cwd, { literais: true });
    if (todos.some((p) => p.incerto)) throw new Error(CAMINHO_INCERTO);
    for (const { dir, src } of todos) {
      if (!dentroDeRepositorio(dir)) continue;
      const top = topoDe(dir, ctx.git), fonte = src !== 'HEAD' && existeRef(top, src, ctx.git) ? src : existeRef(top, 'HEAD', ctx.git) ? 'HEAD' : null;
      if (!fonte || lidos.has(`${top}\0${fonte}`)) continue;
      lidos.add(`${top}\0${fonte}`);
      const fg = avaliaFloorGuard(lerCommits(top, [fonte, '--not', '--remotes'], ctx.git), { prompts: ctx.config.prompts, fasquias: fasquiasDoProjeto(top) });
      if (fg.barrados.length) textos.push(relatorioFloorGuard(fg).barrados);
    }
    return textos.length ? textos.join('\n') : false;
  },
  msg: (texto) => `portão: push barrado.\n${MSG_FLOOR_GUARD(texto)}`,
};
