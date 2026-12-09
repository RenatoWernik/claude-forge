// Regras do núcleo do portão (P07): porte das regras 3, 4, 4b, 5, 7 e 8 de ads:tools/hooks/portao-poteto.mjs (88dadca5) e das quatro do
// kit portao-global.mjs. Formato da tabela do kit: { nome, testa(segmento), testaTudo(comando, ctx), testaFicheiro(caminho, ctx), msg }.
//   testa: cada segmento do comando (sem textos, com os interiores de cmd /c, powershell -Command, bash -c);
//   testaTudo: o comando inteiro, com o contexto (cwd, configuração, ramo de um diretório, worktree descartável, git);
//   testaFicheiro: o caminho de um Edit, Write ou MultiEdit;
//   msg: texto, ou função do que o teste devolveu (texto com os pormenores) e do contexto.
// Cada regra tem o caso de origem no comentário; a mensagem é a correção que o agente lê no momento certo.
import { ASPAS, GITP, GIT_PUSH, comDiretorio, interiores, leituras, semBlocos, semTextos, versoes } from '../comandos.mjs';

const g = (resto, flags = 'i') => new RegExp(GITP + resto, flags);
const ME = 'portão:';

// 4. Apagar bancos e volumes (ADS 29/11: um `docker compose -p <teste> … down -v` apagou o volume da preview, que o compose declara com nome
//    fixo; kit: num projeto anterior uma limpeza com o reset de base de um ORM apagou gasto real): `compose down` com -v/--volumes, `docker volume
//    rm|prune`, `system prune --volumes` (a base do núcleo) e os comandos destrutivos da stack, do campo `portao_dados.apagar_dados` dos perfis
//    (P19b, ADR-0020: o reset de base e o push com perda de dados de cada ferramenta). Uma expressão do perfil que não compila barra (bloqueiaEmErro).
const apagarDados = {
  nome: 'apagar-dados',
  bloqueiaEmErro: true,
  testa: (s, ctx) => /^docker(?:-compose(?:\.exe)?|(?:\.exe)?\s+compose)\b.*\bdown\b.*(?:\s-v\b|\s--volumes\b)/i.test(s)
    || /^docker(?:\.exe)?\s+(?:volume\s+(?:rm|remove|prune)\b|system\s+prune\b.*--volumes\b)/i.test(s)
    || !!ctx?.portaoDados?.().apagar_dados.test(s),
  msg: `${ME} não apague bancos nem volumes (\`down -v\`, \`--volumes\`, \`docker volume rm/prune\`, e o reset de base ou o push com perda de dados da stack): `
    + 'um `down -v` num projeto compose de testes já apagou o banco da preview, que o compose declara com nome fixo. O banco de testes corre em tmpfs e não precisa de volume: '
    + 'para o parar use `docker compose -p <projeto> rm -s -f <serviço>` ou `down` sem -v; para migrar, a migração sem reset da ferramenta. Apagar um banco ou um volume é decisão do responsável: pergunte-lhe. '
    + 'Para limpar o ambiente de testes de uma worktree: `node forge/motor/limpar-testes.mjs --slug <slug>` ou, ao fechá-la, `--fechar <dir>` (nunca volumes).',
};

// 4b. Apagar as redes Docker de toda a máquina (ADS 30/11: um agente correu `docker network prune -f`, que apaga as redes sem contentores de TODOS os
//     projetos, também as dos outros agentes). As opções globais do docker (--context x, -H h) podem vir antes do subcomando. Limites: `sudo docker …`,
//     `VAR=x docker …`, o caminho completo do docker.exe e `docker "network" prune` não se reconhecem (replay de 30/11: 128 568 comandos, 1 barrado, o caso de origem).
const pruneRedes = {
  nome: 'prune-redes',
  testa: (s) => /^docker(?:\.exe)?(?:\s+-{1,2}[\w-]+(?:[= ]\S+)?)*\s+(?:network|system)\s+prune\b/i.test(s),
  msg: `${ME} não use \`docker network prune\` nem \`docker system prune\` (com ou sem -f/--all/--filter): apagam as redes (e, o system, também contentores e imagens) sem dono de TODOS os projetos da máquina, `
    + 'também os dos outros agentes. Para limpar o seu ambiente de testes: `node forge/motor/limpar-testes.mjs --slug <slug>` (só o da sua worktree, nunca volumes nem outros projetos) '
    + 'ou, ao fechar a worktree, `node forge/motor/limpar-testes.mjs --fechar <dir>`. Uma rede de teste que ficou para trás sai com `docker network rm <nome>`.',
};

// 5. Matar processos pelo nome (ADS: `taskkill //IM git.exe` e `taskkill //IM node.exe` nas sessões, replay de 30/11; kit: num projeto anterior um agente matou o
//    electron.exe): apanha também os processos dos outros agentes, os programas do responsável e a própria sessão do Claude Code.
const matarPeloNome = {
  nome: 'matar-pelo-nome',
  testa: (s) => /^taskkill(?:\.exe)?\b.*\/im\b/i.test(s)
    || /^(?:stop-process|kill|spps)\b.*\s-(?:name|processname)\b/i.test(s)
    || (/^pkill\b/i.test(s) && !/\s-[a-zA-Z]*f\b/.test(s)) || /^killall\b/i.test(s)
    || /^wmic\b.*\bprocess\b.*\b(?:delete|terminate)\b/i.test(s),
  testaTudo: (cmd) => versoes(cmd).some((c) => /(?:^|[;&\n(])\s*(?:get-process|gps|ps)(?:\s+-(?:name|processname))?\s+(?!-id\b)[\w*.,-]+[^|;&\n]*\|\s*(?:stop-process|kill|spps)\b/i.test(c)),
  msg: `${ME} não mate processos pelo nome (\`taskkill /IM\`, \`Stop-Process -Name\`, \`Get-Process x | Stop-Process\`, \`pkill <nome>\`, \`killall\`): `
    + 'apanha também os processos dos outros agentes, os programas do responsável e a própria sessão do Claude Code (um `taskkill //IM git.exe` mata '
    + 'todos os git da máquina). Ache o PID do SEU processo pela linha de comando (`Get-CimInstance Win32_Process -Filter "Name=\'node.exe\'" '
    + '| ? CommandLine -match \'<o seu script>\'`, ou `pgrep -f <o seu script>`) e use `taskkill /PID <pid> /T /F`, `Stop-Process -Id <pid>` ou `kill <pid>`.',
};

// 5. Saltar os hooks do git (regra universal do kit; o MVP-CityBank teve um `--no-verify` real): `--no-verify`/`-n`, `-c core.hooksPath=…`,
//    desligar o core.hooksPath. Ler (`git config core.hooksPath`) e instalar (`git config core.hooksPath .githooks`) passam.
const desligaHooksPath = (s) => {
  const m = s.match(g(String.raw`config\b(.*)\bcore\.hooksPath\b(.*)$`));
  if (!m || /\s--(?:get|get-all|get-regexp|list|show-origin)\b|\s-l\b/i.test(m[1] + m[2])) return false;
  if (/\s--unset(?:-all)?\b/i.test(m[1])) return true;
  const v = m[2].trim().split(/\s+/)[0] ?? '';
  return v === '_' || /^(?:\/dev\/null|nul)$/i.test(v);
};
const gitSemHooks = {
  nome: 'git-sem-hooks',
  testa: (s) => g(String.raw`commit\b(?=.*(?:\s--no-verify\b|\s-[a-zA-Z]*n[a-zA-Z]*(?:\s|$)))`, '').test(s)
    || /^git(?:\.exe)?\b.*\s-c\s+core\.hooksPath\b/i.test(s) || desligaHooksPath(s),
  msg: `${ME} não salte os hooks do git (\`--no-verify\`/\`-n\`, \`-c core.hooksPath=…\`, desligar o core.hooksPath): são as checagens que `
    + 'correm sozinhas. Se um hook acusa algo, corrija o ficheiro; se for falso positivo, corrija o hook com o caso no teste dele.',
};

// Deitar fora alterações por commitar (kit, regra 3: podem ser de outro agente ou do responsável): `git reset --hard`, `git clean -f`, `git checkout -- .`,
// `git restore .`. O ADS deixava-os passar (42 usos medidos, todos em árvores descartáveis: worktrees de merge e clones de referência); o Forge barra-os,
// salvo numa worktree descartável do merge verificado (ver `eDescartavel` no motor: <tmpdir>/mv-XXXXXX com `.git` ficheiro). Um -C entre aspas
// ou um `cd` entre aspas não se resolve (não se sabe onde corre): barra sempre.
const deitaFora = (s) => g(String.raw`reset\b.*\s--hard\b`).test(s)
  || g(String.raw`clean\b.*\s-(?:[a-zA-Z]*f|-force\b)`, '').test(s)
  || g(String.raw`checkout\b(?:.*\s--)?\s+\.(?:\s|$)`).test(s)
  || (g(String.raw`restore\b.*\s\.(?:\s|$)`).test(s) && !(/\s(?:--staged|-S)\b/.test(s) && !/\s(?:--worktree|-W)\b/.test(s)));
// #1: lê o comando em cada leitura das aspas (uma crase dentro de aspas duplas não esconde o comando do meio); um argumento com aspas literais lê-se sem
// elas (`git checkout -- "."` é `git checkout -- .`); um diretório com aspas, expansão, crase ou aspa por fechar não se resolve e barra (como antes).
const deitarForaTrabalho = {
  nome: 'deitar-fora-trabalho',
  testaTudo: (cmd, ctx) => comDiretorio(cmd, ctx.cwd, { argumentos: true }).some(({ l, dir, incerto }) => deitaFora(l) && (incerto || !ctx.descartavel(dir))),
  msg: `${ME} não deite fora alterações por commitar (\`git reset --hard\`, \`git clean -f\`, \`git checkout -- .\`, \`git restore .\`): `
    + 'podem ser de outro agente ou do responsável. Para tirar do índice use `git reset -q <ficheiro>`; para desfazer um ficheiro seu, '
    + '`git restore <ficheiro>`; para guardar tudo à parte, `git stash push -u -m <motivo>`; para pôr um ramo numa ref, `git switch -C <ramo> <ref>` '
    + '(recusa se houver alterações por commitar) ou uma worktree nova. Só a worktree descartável do merge verificado deixa passar, e só com o caminho '
    + 'escrito literal, sem aspas: um diretório (`cd`, `-C`) entre aspas, com expansão, crase ou aspa por fechar não se resolve (o portão não corre a shell).',
};

// 7. `git merge` direto num ramo de lote (ADS #448: 7+ regressões de integração entre lotes só apareceram na suíte completa, 3 h depois). O ramo é o do
//    diretório onde o merge corre (cwd, `cd`, `-C`); um `git checkout|switch <lote>` antes dele no mesmo comando conta (o HEAD só muda depois). `--abort`
//    e `--quit` passam; um `git pull` sem `--ff-only` nem `--rebase` conta como merge; `merge-base`, `merge-tree` e `merge-file` não são `merge`.
//    O prefixo dos lotes vem da configuração (ramos.prefixo_lote).
const GIT_MERGE = /^git(?:\.exe)?((?:\s+(?:-C|-c)\s+\S+)*)\s+merge(?:\s+(.*))?$/i;
const GIT_PULL = /^git(?:\.exe)?((?:\s+(?:-C|-c)\s+\S+)*)\s+pull(?:\s+(.*))?$/i;
// o ramo em que um `checkout|switch` deixa o HEAD: o nome do `-b|-B|-c|-C`, ou o primeiro argumento que não é opção; `--detach` e um ref com `/`
// não são um ramo (''); `checkout <ref> -- <ficheiro>` só restaura ficheiros e não muda o HEAD (null)
function ramoDeCheckout(args) {
  const t = args.trim().split(/\s+/).filter(Boolean);
  if (t.some((x) => /^(?:-d|--detach)$/.test(x))) return '';
  const i = t.findIndex((x) => /^-[bBcC]$/.test(x));
  if (i >= 0) return t[i + 1] ?? '';
  return t.includes('--') ? null : (t.find((x) => !x.startsWith('-')) ?? '');
}
// #1: em cada leitura das aspas, com os textos literais lidos sem aspas (`git checkout "lote-x"` deixa o HEAD no lote-x); um merge num diretório
// que não se resolve, ou depois de um checkout para um ramo que não se resolve (expansão, crase), barra: o ramo não se sabe.
const DESCONHECIDO = Symbol('ramo desconhecido');
// Cada segmento de cada leitura das aspas com o ramo do HEAD onde corre: visita(s, atual, incerto) → true barra; atual() é o ramo que um
// `checkout|switch` anterior deste comando deixou nesse diretório, ou ramo(dir) (só se lê quando a regra o pede).
function algumSegmento(cmd, cwd, ramo, opcoes, visita) {
  return leituras(cmd).some((aspas) => {
    const decididos = new Map(); // diretório → o ramo que um checkout|switch deste comando lá deixa
    for (const { l: s, dir, incerto } of comDiretorio(cmd, cwd, { ...opcoes, aspas })) {
      const co = s.match(g(String.raw`(?:checkout|switch)\b(.*)$`));
      if (co) { const r = ramoDeCheckout(co[1]); if (r !== null) decididos.set(dir, r === '_' || /[$`%]/.test(r) ? DESCONHECIDO : r); continue; }
      if (visita(s, () => (decididos.has(dir) ? decididos.get(dir) : ramo(dir)), incerto)) return true;
    }
    return false;
  });
}
export function eMergeEmLote(cmd, cwd, ramo, prefixo = 'lote-') {
  return algumSegmento(cmd, cwd, ramo, { literais: true, semAspasCru: true }, (s, atual, incerto) => {
    const m = s.match(GIT_MERGE) ?? (!/(?:^|\s)(?:--ff-only|--rebase|-r)\b/.test(s) ? s.match(GIT_PULL) : null);
    if (!m || /(?:^|\s)--(?:abort|quit)\b/.test(m[2] ?? '')) return false;
    const r = atual();
    return incerto || r === DESCONHECIDO || r.startsWith(prefixo);
  });
}
const mergeEmLote = {
  nome: 'merge-em-lote',
  testaTudo: (cmd, ctx) => eMergeEmLote(cmd, ctx.cwd, ctx.ramo, ctx.config.prefixoLote),
  msg: (_, ctx) => `${ME} não use \`git merge\` direto num ramo \`${ctx.config.prefixoLote}*\`: regressões de integração entre lotes só aparecem na suíte completa, horas depois, `
    + 'e um vermelho herdado acaba aceite como «já falhava» sem prova. Junte com `node forge/motor/merge-verificado.mjs <origem> <destino> --aplicar`: faz o merge numa worktree descartável, '
    + 'corre as suítes afetadas pela união dos dois lados e só avança o destino se nada de novo ficou vermelho (sem --aplicar é um ensaio). Um lote atrás da origin/main só aceita uma origem '
    + 'que contenha a ponta dela: `node forge/motor/merge-verificado.mjs origin/main <lote> --aplicar` primeiro, e só depois os tickets. '
    + 'Um diretório (`cd`, `-C`) ou um ramo de `checkout`/`switch` entre aspas com expansão, crase ou aspa por fechar não se resolve (o portão não corre a shell): escreva-o literal.',
};

// Commit e push no principal só pelo orquestrador (#18; o caso de origem é a tabela «regra → quem a impõe» de 09/12: a regra era «só texto» e um
//    implementador ou o agente de merge podia fazer commit ou push no principal). Só corre quando a entrada do hook traz `agent_id`, que o Claude Code
//    põe dentro de um subagente ou de um teammate (prova empírica e documentação na emenda da ADR-0013). O `agent_type` não conta: também aparece numa
//    sessão principal lançada com `--agent`. Barra `git commit` com o HEAD no principal e o `git push` cujo destino é o principal: refspec explícito
//    (`main`, `HEAD:main`, `x:refs/heads/main`, `:main`, `--delete main`), push sem refspec ou com `HEAD` a partir do principal, `--all`, `--mirror`,
//    `--branches`, e um destino com glob. Um `checkout|switch` antes, no mesmo comando, decide o ramo; um diretório, ramo ou destino que não se resolve
//    (expansão, crase, aspa por fechar) barra. Limite declarado: um processo à parte (terminal, outro `claude -p`, Codex) não traz `agent_id`.
const GIT_COMMIT = g(String.raw`commit(?=\s|$)`);
const GIT_PUSH_ARGS = /^git(?:\.exe)?(?:\s+-[Cc]\s+\S+)*\s+push\b(.*)$/i;
export function eCommitOuPushNoPrincipal(cmd, cwd, ramo, principal = 'main') {
  if (!/\bgit\b/i.test(cmd) || !/\b(?:commit|push)\b/i.test(cmd)) return false; // caminho quente: nada a ler
  const ePrincipal = (r) => r === DESCONHECIDO || r === '_' || r.includes('*') || r.replace(/^refs\/heads\//, '') === principal;
  return algumSegmento(cmd, cwd, ramo, { literais: true }, (seg, atual, incerto) => {
    const s = seg.replace(/^[(\s]+|[)\s]+$/g, '').replace(/^(?:\w+=\S*\s+)+/, ''); // `(… && git push x)` e `X=1 git push`
    const doHead = () => incerto || ePrincipal(atual());
    if (GIT_COMMIT.test(s)) return doHead();
    const p = s.match(GIT_PUSH_ARGS);
    if (!p) return false;
    const toks = p[1].trim().split(/\s+/).filter(Boolean), args = [];
    let apaga = false;
    for (let i = 0; i < toks.length; i++) {
      const t = toks[i];
      if (/^(?:\d|\*)?>>?$|^(?:-o|--push-option|--repo|--receive-pack|--exec)$/.test(t)) { i++; continue; } // o valor vem a seguir
      if (/^--(?:all|mirror|branches)$/.test(t)) return true;
      if (/^(?:-d|--delete)$/.test(t)) apaga = true;
      if (!t.startsWith('-') && !/^(?:\d|\*)?>/.test(t)) args.push(t);
    }
    const specs = args.slice(1); // o primeiro é o remoto
    if (!specs.length) return doHead(); // `git push` solto: o ramo atual
    return specs.some((sp) => {
      const [a, b] = sp.replace(/^\+/, '').split(':');
      if (b === undefined && !apaga && (a === 'HEAD' || a === '@')) return doHead();
      return ePrincipal(apaga || b === undefined ? a : b);
    });
  });
}
const principalSoOrquestrador = {
  nome: 'principal-so-orquestrador',
  bloqueiaEmErro: true, // o ramo de um repositório que não se lê barra (só dentro de um subagente)
  testaTudo: (cmd, ctx) => !!ctx.agente && eCommitOuPushNoPrincipal(cmd, ctx.cwd, ctx.ramoEstrito, ctx.config.principal),
  msg: (_, ctx) => `${ME} está num subagente (${ctx.agente.tipo ?? 'sem agent_type'}) e este comando faz commit no \`${ctx.config.principal}\` ou push para o \`${ctx.config.principal}\`: `
    + 'commit e push no principal são só do orquestrador, depois de aceitar o ticket ou o lote. Faça o commit no seu ramo, na sua worktree (se o HEAD está no principal, '
    + '`git switch -c <o seu ramo>` primeiro), empurre só esse ramo (`git push -u origin <o seu ramo>`) e diga ao orquestrador o ramo e o HEAD para ele integrar. '
    + 'O agente de merge empurra só o ramo de integração. `--all`, `--mirror` e um diretório, ramo ou destino com expansão, crase ou aspa por fechar também barram: escreva-os literais.',
};

// 8. Escrever à mão no checkpoint do orquestrador (ADS #450: a hora das linhas escritas à mão saiu errada 4 vezes em 29–30/11). Barra o comando que ESCREVE
//    (Add/Set/Clear-Content, Out-File, tee, `>`/`>>`, sed -i, [IO.File]::Append|Write*) em `.checkpoints/<orquestrador>[-*].md` (nome na configuração), também
//    embrulhado, entre aspas ou numa variável do mesmo comando; ler, copiar e o texto que só cita o caminho passam. Edit, Write e MultiEdit também.
const ckpts = new Map();
const ckptRe = (nome) => {
  if (!ckpts.has(nome)) { const n = `${nome.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:-[^\\\\/]*)?\\.md$`; ckpts.set(nome, new RegExp(`(?:^|[\\\\/])\\.checkpoints[\\\\/]${n}|^${n}|\\$[^\\s]*[\\\\/]${n}`, 'i')); }
  return ckpts.get(nome);
};
const ESCREVE = /(?:^|[\s({])(?:add-content|ac|set-content|sc|out-file|tee-object|tee|clear-content|clc)(?=\s|$)|\bsed\b(?:\s+\S+)*?\s+(?:-[a-z]*i[a-z]*|--in-place)\b|\[(?:system\.)?io\.file\]::(?:append|write)\w*/i;
export function eEscreveCheckpoint(cmd, nome = 'orquestrador') {
  const CKPT = ckptRe(nome);
  // #1: em cada leitura das aspas (uma crase dentro de aspas duplas não esconde a escrita do meio)
  return leituras(cmd).some((aspas) => [cmd, ...interiores(cmd)].some((c) => {
    const q = [];
    const t = semBlocos(c).replace(aspas, (m) => `\u0001${q.push(m.slice(1, -1)) - 1}\u0001`); // o texto entre aspas sai, o conteúdo fica guardado para os caminhos
    const expande = (x) => x.replace(/\u0001(\d+)\u0001/g, (_, i) => q[i]);
    const eCkpt = (x) => CKPT.test(expande(x));
    const vars = new Set();
    const eAlvo = (x) => eCkpt(x) || vars.has(/^\$\{?(\w+)\}?$/.exec(expande(x))?.[1]);
    return t.split(/&&|\|\||[;&|\n]/).some((s) => {
      const atrib = s.match(/^\s*\$(\w+)\s*=\s*(\S+)/);
      if (atrib && eCkpt(atrib[2])) vars.add(atrib[1]);
      const lido = s.replace(/\(\s*(?:get-content|gc|cat|type)\b[^()]*\)/gi, ' '); // `Set-Content out.txt (Get-Content ckpt)` só lê o checkpoint
      return [...lido.matchAll(/>>?\s*(\S+)/g)].some((m) => eAlvo(m[1])) || (ESCREVE.test(lido) && lido.split(/[\s,():=]+/).some(eAlvo));
    });
  }));
}
const checkpointAMao = {
  nome: 'checkpoint-a-mao',
  testaTudo: (cmd, ctx) => eEscreveCheckpoint(cmd, ctx.config.orquestrador),
  testaFicheiro: (caminho, ctx) => ckptRe(ctx.config.orquestrador).test(caminho),
  msg: `${ME} não escreva à mão no checkpoint do orquestrador (\`Add-Content\`/\`Set-Content\`/\`>>\`/\`tee\`/\`sed -i\`/Edit/Write): a hora das linhas escritas à mão `
    + 'já saiu errada 4 vezes. Acrescente a linha pelo script, que põe a hora do relógio local: `node forge/continuidade/checkpoint.mjs "<texto>"` '
    + '(`--arquivo <ficheiro>` para outro). O texto não leva a hora: um texto que começa por uma hora é recusado. As linhas antigas não se reescrevem.',
};

// 3. `git push` de um commit `fix` que não toca em nenhum teste, lint ou checagem e não diz que checagem já apanha o bug (`Checagem: <caminho>` no corpo):
//    cada bug vira uma checagem (ADS D-0108, método da Lauren Tan). Lê os commits por enviar do diretório de cada push, numa só chamada ao git.
export const FIX = /^fix(?:\([^)]*\))?!?:/i;
// A base neutra do que conta como teste ou checagem; os ficheiros de teste e de lint de cada stack vêm do `portao_dados.ficheiros_teste` dos perfis (P19b).
export const TESTE = [/(^|\/)tests?\//, /(^|\/)testes\//, /(^|\/)e2e\//, /\.(?:test|spec)\.[cm]?js$/, /(^|\/)preflight[\w.-]*\.[cm]?js$/];
export function fixSemChecagem({ assunto, ficheiros, corpo, existe, teste = /(?!)/ }) {
  if (!FIX.test(assunto)) return null;
  if (ficheiros.length && ficheiros.every((f) => /\.md$/i.test(f))) return null; // correção de texto, não de código
  if (ficheiros.some((f) => TESTE.some((r) => r.test(f)) || teste.test(f))) return null;
  const ditas = [...corpo.matchAll(/^Checagem:\s*(\S+)\s*$/gim)].map((m) => m[1]);
  if (ditas.some((c) => existe(c))) return null;
  return ditas.length ? `diz Checagem: ${ditas.join(', ')}, mas esse ficheiro não existe` : 'não toca em nenhum teste, lint ou checagem';
}
export function fixesPorChecar(dir, git, teste) {
  const r = git(dir, 'log', '--no-merges', '--max-count=200', '--name-only', '--format=%x01%H%x02%s%x02%b%x02', 'HEAD', '--not', '--remotes');
  if (r.status !== 0) return [];
  const maus = [];
  for (const bloco of r.stdout.split('\x01').filter(Boolean)) {
    const [sha, assunto, corpo, resto = ''] = bloco.split('\x02');
    if (!FIX.test(assunto)) continue;
    const motivo = fixSemChecagem({ assunto, corpo, ficheiros: resto.split(/\r?\n/).filter(Boolean), existe: (c) => git(dir, 'cat-file', '-e', `HEAD:${c}`).status === 0, teste });
    if (motivo) maus.push(`${sha.slice(0, 7)} «${assunto}» ${motivo}`);
  }
  return maus;
}
const fixSemChecagemRegra = {
  nome: 'fix-sem-checagem',
  push: true,
  testaTudo: (cmd, ctx) => {
    // A3: um caminho literal entre aspas resolve-se; um com expansão (incerto) não se lê aqui: a ranhura floor-guard barra esse push
    const dirs = [...new Set(comDiretorio(cmd, ctx.cwd, { literais: true }).filter(({ s, incerto }) => GIT_PUSH.test(s) && !incerto).map(({ dir }) => dir))];
    return dirs.flatMap((d) => fixesPorChecar(d, ctx.git, ctx.portaoDados().ficheiros_teste)).join('\n  ') || false;
  },
  msg: (maus) => `${ME} push barrado: cada bug vira uma checagem; estes commits \`fix\` não deixam nenhuma checagem que apanhe o bug da próxima vez:\n  ${maus}\n`
    + 'Escolha uma: um teste que falhava antes da correção; uma regra de lint; uma linha nova no preflight (falha de ambiente). Se um teste que já existe apanha este bug, '
    + 'escreva no corpo do commit a linha `Checagem: <caminho do teste>` (git commit --amend, ou um commit novo `fix` que a traga). Depois volte a fazer o push.',
};

// A ordem é a do decide do ADS (o checkpoint primeiro; os volumes antes do prune). As ranhuras dos outros pacotes entram entre elas no motor.
export const REGRAS = { checkpointAMao, apagarDados, pruneRedes, matarPeloNome, gitSemHooks, deitarForaTrabalho, mergeEmLote, principalSoOrquestrador, fixSemChecagem: fixSemChecagemRegra };
export { semTextos };
