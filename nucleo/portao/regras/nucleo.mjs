// Regras do núcleo do portão (P07): regras universais e porte das regras centrais do portão original.
// kit portao-global.mjs. Formato da tabela do kit: { nome, testa(segmento), testaTudo(comando, ctx), testaFicheiro(caminho, ctx), testaAgente(inp, ctx), msg }.
//   testa: cada segmento do comando (sem textos, com os interiores de cmd /c, powershell -Command, bash -c);
//   testaTudo: o comando inteiro, com o contexto (cwd, configuração, ramo de um diretório, worktree descartável, git);
//   testaFicheiro: o caminho de um Edit, Write ou MultiEdit;
//   testaAgente: a entrada de um lançamento de subagente (Agent no Claude Code, invoke_subagent traduzido pelo portao-agy.mjs);
//   msg: texto, ou função do que o teste devolveu (texto com os pormenores) e do contexto.
// Cada regra tem o caso de origem no comentário; a mensagem é a correção que o agente lê no momento certo.
import { isAbsolute, resolve } from 'node:path';
import { ASPAS, CD, GITP, GIT_PUSH, comDiretorio, interiores, leituras, noWin, semBlocos, semTextos, versoes } from '../comandos.mjs';

const g = (resto, flags = 'i') => new RegExp(GITP + resto, flags);
const ME = 'portão:';
// um redirecionamento (`>x`, `2>>x`, `&>x`, `2>&1`, `<x`, `2>$null`); o operador sozinho (`>`, `2>`, `>|`, `<<<`) leva o destino na palavra seguinte
const REDIRECIONA = /^(?:\d+|[*&])?(?:>>?|<)/, SO_OPERADOR = /^(?:\d+|[*&])?(?:>>?\|?|<<?<?|<>)$/;
const eRedirecionamento = (x) => REDIRECIONA.test(x) && !x.includes('(') && !x.includes('\x60'); // `<(cmd)` é uma substituição de processo

// 4. Apagar bancos e volumes (projeto anterior 29/11: um `docker compose -p <teste> … down -v` apagou o volume da preview, que o compose declara com nome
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

// 4b. Apagar as redes Docker de toda a máquina (projeto anterior 30/11: um agente correu `docker network prune -f`, que apaga as redes sem contentores de TODOS os
//     projetos, também as dos outros agentes). As opções globais do docker (--context x, -H h) podem vir antes do subcomando. Limites: `sudo docker …`,
//     `VAR=x docker …`, o caminho completo do docker.exe e `docker "network" prune` não se reconhecem (replay de 30/11: 128 568 comandos, 1 barrado, o caso de origem).
const pruneRedes = {
  nome: 'prune-redes',
  testa: (s) => /^docker(?:\.exe)?(?:\s+-{1,2}[\w-]+(?:[= ]\S+)?)*\s+(?:network|system)\s+prune\b/i.test(s),
  msg: `${ME} não use \`docker network prune\` nem \`docker system prune\` (com ou sem -f/--all/--filter): apagam as redes (e, o system, também contentores e imagens) sem dono de TODOS os projetos da máquina, `
    + 'também os dos outros agentes. Para limpar o seu ambiente de testes: `node forge/motor/limpar-testes.mjs --slug <slug>` (só o da sua worktree, nunca volumes nem outros projetos) '
    + 'ou, ao fechar a worktree, `node forge/motor/limpar-testes.mjs --fechar <dir>`. Uma rede de teste que ficou para trás sai com `docker network rm <nome>`.',
};

// 5. Matar processos pelo nome (projeto anterior: `taskkill //IM git.exe` e `taskkill //IM node.exe` nas sessões, replay de 30/11; kit: num projeto anterior um agente matou o
//    electron.exe; T22, num projeto anterior: `pkill -f` genérico e comandos via `ssh` / `gh codespace ssh`): apanha também os processos dos outros agentes, os programas do
//    responsável e a própria sessão do Claude Code.
const PKILL_COM_VALOR = /^-[FGPgstUudO]$/;
const ePadraoPkillEspecifico = (padrao) => {
  if (!padrao) return false;
  if (/(?:[^\s\\/][\\/][^\s\\/]|[\\/][^\s\\/]{2,})/.test(padrao)) return true;
  if (/\b[\w-]+\.[a-z]{2,5}(?:\s|$)/i.test(padrao)) return true;
  if (/:[0-9]{2,5}\b|\b[0-9]{4,5}\b/.test(padrao)) return true;
  return false;
};
const ePkillFAmplo = (cmd) => leituras(cmd).some((aspas) => [cmd, ...interiores(cmd)].some((c) => {
  const textos = [];
  const marcado = semBlocos(c).replace(aspas, (m) => `\u0001${textos.push(m.slice(1, -1)) - 1}\u0001`);
  const expande = (x) => x.replace(/\u0001(\d+)\u0001/g, (_, i) => textos[i]);
  return marcado.split(/&&|\|\||[;&|\n{}]/).some((seg) => {
    const s = seg.trim().replace(/^[(\s]+/, '').replace(/^(?:\w+=\S*\s+)+/, '');
    const m = /^(?:.*[\\/])?pkill\b(.*)$/i.exec(s);
    if (!m) return false;
    const toks = m[1].trim().split(/\s+/).filter(Boolean);
    let temF = false, fimOpcoes = false;
    const args = [];
    for (let i = 0; i < toks.length; i++) {
      if (eRedirecionamento(toks[i])) { if (SO_OPERADOR.test(toks[i])) i++; continue; }
      const t = expande(toks[i]);
      if (!fimOpcoes && t === '--') { fimOpcoes = true; continue; }
      if (!fimOpcoes && t.startsWith('-') && t !== '-') {
        if (/^--full$/i.test(t) || /^-[a-zA-Z]*f[a-zA-Z]*$/.test(t)) temF = true;
        if (PKILL_COM_VALOR.test(t)) i++;
        continue;
      }
      args.push(t);
    }
    return temF && !ePadraoPkillEspecifico(args.join(' ').trim());
  });
}));
const matarPeloNome = {
  nome: 'matar-pelo-nome',
  testa: (s) => /^taskkill(?:\.exe)?\b.*\/im\b/i.test(s)
    || /^(?:stop-process|kill|spps)\b.*\s-(?:name|processname)\b/i.test(s)
    || (/^pkill\b/i.test(s) && !/\s-[a-zA-Z]*f\b/.test(s)) || /^killall\b/i.test(s)
    || /^wmic\b.*\bprocess\b.*\b(?:delete|terminate)\b/i.test(s),
  testaTudo: (cmd) => versoes(cmd).some((c) => /(?:^|[;&\n(])\s*(?:get-process|gps|ps)(?:\s+-(?:name|processname))?\s+(?!-id\b)[\w*.,-]+[^|;&\n]*\|\s*(?:stop-process|kill|spps)\b/i.test(c))
    || ePkillFAmplo(cmd),
  msg: `${ME} não mate processos pelo nome (\`taskkill /IM\`, \`Stop-Process -Name\`, \`Get-Process x | Stop-Process\`, \`pkill <nome>\`, \`pkill -f\` genérico, \`killall\`, inclusive dentro de \`ssh\` ou \`gh codespace ssh\`): `
    + 'apanha também os processos dos outros agentes, os programas do responsável e a própria sessão do Claude Code (um `taskkill //IM git.exe` mata '
    + 'todos os git da máquina). Use um PID ou caminho específico de script: ache o PID do SEU processo pela linha de comando (`Get-CimInstance Win32_Process -Filter "Name=\'node.exe\'" '
    + '| ? CommandLine -match \'<o seu script>\'`, ou `pgrep -f <caminho/do/script>`) e use `taskkill /PID <pid> /T /F`, `Stop-Process -Id <pid>` ou `kill <pid>`.',
};

// 5. Saltar os hooks do git (regra universal do kit; caso real anterior de `--no-verify`): `--no-verify`/`-n`, `-c core.hooksPath=…`,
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
// `git restore .`. O projeto anterior deixava-os passar (42 usos medidos, todos em árvores descartáveis: worktrees de merge e clones de referência); o Forge barra-os,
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

// 7. `git merge` direto num ramo de lote (projeto anterior #448: 7+ regressões de integração entre lotes só apareceram na suíte completa, 3 h depois). O ramo é o do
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

// 8. Escrever à mão no checkpoint do orquestrador (projeto anterior #450: a hora das linhas escritas à mão saiu errada 4 vezes em 29–30/11). Barra o comando que ESCREVE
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

// Forjar a raiz de confiança local da verificação (T5a, critério V9, defesa em profundidade; caso de origem: revisão independente de 13/12, achado C1,
//    portao-repro). O verificador de risco lê a política, o histórico e os testes protegidos dos objetos do clone; a evidência E2E lê as provas locais
//    de <pasta do git>/forge/provas-e2e; o veredito do revisor fica em <pasta do git>/forge-vereditos. Com `agent_id` de subagente o portão deixava
//    passar os três comandos com que isso se forja: `git replace` (troca um objeto sem mudar nenhum SHA), `git hash-object -w` (grava o objeto falso)
//    e a escrita à mão nessas duas pastas. Só corre com `agent_id` na entrada, como a principal-so-orquestrador: a sessão principal passa, e um
//    processo à parte (terminal, outro `claude -p`) não traz `agent_id`. Ler passa: `git replace -l`, `git hash-object` sem -w, `cat` e `ls` das
//    pastas. Os scripts do Forge que lá escrevem por dentro (prova-e2e.mjs, risco.mjs aceitar) passam, porque o comando não nomeia a pasta.
//    Limites declarados (o portão não corre a shell): um alias do git; uma substituição de comando dentro de aspas (`"$(git replace …)"`); um script
//    num ficheiro, no corpo de um heredoc ou entregue ao interpretador pelo stdin (`echo … | bash`); um comando em base64 (`powershell
//    -EncodedCommand`); o git lançado de dentro do código de outro programa (`node -e "…execSync('git replace …')"`); um programa à frente do git
//    que não é palavra reservada da shell (`env`, `sudo`, `xargs`, `wsl`, `Start-Process`); a gramática própria do cmd dentro de um
//    `cmd /c` (`if exist x git …`, `for %i in (…) do git …`); a pasta do git pedida ao próprio git (`$(git rev-parse --git-dir)/forge/…`); um
//    caminho montado por partes no código (`join('.git', 'forge')`); um programa que escreve e não está na lista dos que escrevem; e os outros
//    modos de mexer nos objetos (`git update-ref refs/replace/…`, escrever em .git/objects ou em .git/info/grafts). Copiar DE uma das pastas com
//    `cp` ou `Copy-Item` também barra (o comando escreve e nomeia a pasta): para ler use `cat`.
//
// A leitura própria da regra (ronda 2 da crítica, 14/12: quatro classes de entradas passavam e a expressão do git tinha retrocesso exponencial). O
// leitor comum (comandos.mjs) troca cada texto entre aspas por ` _ `, o que parte `--git-dir=".git"` em duas palavras; parte o comando no `&` de um
// `2>&1`; e só conhece o embrulho com `-c` sozinho e o `/c` logo a seguir a `cmd`. Aqui o comando lê-se por palavras, numa passagem, sem expressões
// com retrocesso (ADR-0019: o custo cresce em linha com o tamanho do comando):
//   - cada texto entre aspas fica uma marca colada ao que o rodeia (a palavra fica inteira, como a shell a vê) com o conteúdo guardado;
//   - um `&` ou um `|` de um redirecionamento (`2>&1`, `&>`, `>|`) não parte o comando;
//   - o interior de um embrulho lê-se com qualquer conjunto de opções do interpretador (`bash -lc`, `sh -e -c`, `cmd /d /c`, `cmd //c`,
//     `powershell "…"`, `pwsh -NoProfile -Command …`) e de `eval`, `iex` e `Invoke-Expression`, recursivamente; o ficheiro de um script e os
//     argumentos dele não são comando, e um texto entre aspas que só cita um embrulho (a mensagem de um commit) também não: o embrulho procura-se
//     nas palavras do comando, e não no texto cru como no leitor comum.
const MARCA_T = /\u0001(\d+)\u0001/g;
const PARTE = /&&|\|\||[;\n]|(?<![<>])&(?!>)|(?<!>)\|/;
const PARTE_COM_CHAVES = /&&|\|\||[;\n{}]|(?<![<>])&(?!>)|(?<!>)\|/;
const palavras = (s) => s.split(/\s+/).filter(Boolean);
const desescapa = (x) => x.replace(/\\"/g, '"').replace(/\x60"/g, '"');
// sem os `)` e as crases do fim (`$(git replace a b)`, a palavra que fecha a substituição); um ciclo, e não `[)\x60]+$`, que é quadrático
function semFechos(x) { let f = x.length; while (f > 0 && (x[f - 1] === ')' || x[f - 1] === '\x60')) f--; return f === x.length ? x : x.slice(0, f); }
const nomeDoPrograma = (v) => v.replace(/^.*[\\/]/, '').replace(/\.exe$/i, '').toLowerCase();
// O resto da linha que abre um heredoc do bash é comando (`cat <<FIM > ficheiro`, `cat <<FIM | git hash-object -w --stdin`) e o semBlocos leva-o com
// o corpo. Esta regra lê o comando com o corpo fora e esse resto no lugar. A expressão é a do semBlocos, aplicada abertura a abertura: cada `<<` sem
// fecho (um deslocamento de bits em código inline, um `<<<`) custa-lhe o resto do comando, por isso depois de 64 falhadas as seguintes ficam por
// tirar (o corpo lê-se como comando; nenhum comando real chega lá).
const HEREDOC = /<<-?\s*(['"]?)(\w+)\1([^\n]*)\n[\s\S]*?\n\s*\2\s*(?=\n|$)/y;
function semCorposDeHeredoc(cmd) {
  const s = String(cmd);
  let fora = '', feito = 0, falhadas = 0;
  for (let a = s.indexOf('<<'); a >= 0 && falhadas <= 64; a = s.indexOf('<<', a)) {
    HEREDOC.lastIndex = a;
    const m = HEREDOC.exec(s);
    if (!m) { falhadas++; a++; continue; }
    fora += `${s.slice(feito, a)} ${m[3]} `;
    feito = a += m[0].length;
  }
  return feito ? fora + s.slice(feito) : s;
}
// Os here-strings do PowerShell (`@'…'@`, `@"…"@`) saem, como no semBlocos, mas à procura do fecho com indexOf: uma abertura sem fecho não custa nada.
function semHereStrings(s) {
  const ultimo = { "'": s.lastIndexOf("'@"), '"': s.lastIndexOf('"@') };
  let fora = '', feito = 0;
  for (let a = s.indexOf('@'); a >= 0; a = s.indexOf('@', a)) {
    const c = s[a + 1];
    if ((c !== "'" && c !== '"') || ultimo[c] < a + 2) { a++; continue; }
    fora += `${s.slice(feito, a)} `;
    feito = a = s.indexOf(`${c}@`, a + 2) + 2;
  }
  return feito ? fora + s.slice(feito) : s;
}

// Os comandos que um interpretador recebe na linha de comando, em cada segmento de t (o texto já com as marcas; q: o conteúdo de cada texto entre
// aspas; o: o texto com as aspas). O interpretador conta em qualquer palavra do segmento (`xargs -I{} bash -c "…"`), como no leitor comum. Cada
// palavra do segmento lê-se uma vez: a procura segue depois do que o interpretador consumiu, ou pára quando o resto do segmento já é o interior.
const SH = /^(?:ba|z|da|k|a|fi)?sh$/, PS = /^(?:powershell|pwsh)$/, EVAL = /^(?:eval|iex|invoke-expression)$/;
const PARTE_G = new RegExp(PARTE.source, 'g');
function embrulhados(t, q, o) {
  const lit = (x) => x.replace(MARCA_T, (_, i) => q[i]);
  // o interior como o interpretador o recebe: o primeiro argumento sem as aspas de fora, os outros com as suas
  const interior = (txt) => desescapa(txt.replace(MARCA_T, (_, i, onde) => (onde === 0 ? q[i] : o[i])));
  const fora = [];
  for (const linha of t.split('\n')) {
    // O comando sem aspas vai até ao fim do segmento. O primeiro de cada linha lê-se até ao fim da linha, como no leitor comum (só aperta: em
    // `cmd /c cd .git && echo x > forge/a` o `cd` conta para a escrita seguinte); um por linha, para o custo não crescer com o quadrado.
    let livre = true, ini = 0;
    PARTE_G.lastIndex = 0;
    for (let sep; ini <= linha.length; ini = sep ? sep.index + sep[0].length : linha.length + 1) {
      sep = PARTE_G.exec(linha);
      const fim = sep ? sep.index : linha.length, p = [], em = [];
      for (const m of linha.slice(ini, fim).matchAll(/\S+/g)) { p.push(m[0]); em.push(ini + m.index); }
      const le = (de) => { // o que vai da posição `de` da linha até ao fim do segmento (ou da linha)
        const txt = linha.slice(de, fim).trim();
        if (!txt) return;
        if (livre && !txt.startsWith('\u0001')) { livre = false; fora.push(interior(linha.slice(de).trim())); } else fora.push(interior(txt));
      };
      for (let i = 0; i < p.length; i++) {
        const nome = nomeDoPrograma(lit(p[i].replace(/^.*[(\x60={]/, '')));
        if (SH.test(nome)) {
          // sh, bash, zsh: o comando é o primeiro argumento depois de um grupo de opções curtas com `c` (`-c`, `-lc`, `-ec`, `-l -c`, `-o pipefail -c`);
          // sem esse grupo, o primeiro argumento é o ficheiro de um script e o resto são os argumentos dele
          let c = false, j = i + 1;
          for (; j < p.length; j++) {
            if (eRedirecionamento(p[j])) { if (SO_OPERADOR.test(p[j])) j++; continue; }
            const v = lit(p[j].replace(/^\$(?=\u0001)/, '')); // `$'…'`: as aspas ANSI-C do bash
            if (!/^[-+]\S*$/.test(v)) {
              if (c && p[j].includes('\u0001')) fora.push(desescapa(v)); // com aspas, o comando é essa palavra
              else if (c) { le(em[j]); j = p.length; } // sem aspas lê-se o resto, como no leitor comum, e a procura pára aí
              break;
            }
            if (/^-[a-zA-Z]*c[a-zA-Z]*$/.test(v)) c = true;
            if (/^[-+][a-zA-Z]*[oO]$|^--(?:rcfile|init-file)$/.test(v)) j++; // o valor da opção vem a seguir (`-o pipefail`, `-euo pipefail`)
          }
          i = c ? j : j - 1; // sem `c`, a palavra onde a procura parou lê-se a seguir: pode ser outro interpretador
        } else if (nome === 'cmd') {
          // cmd: o resto depois de `/c` ou `/k` (com `//c` no Git Bash e outras opções antes: `/d /c`, `/s /c`, `/v:on /c`)
          let j = i + 1;
          for (; j < p.length && p[j].startsWith('/'); j++) {
            const m = /^\/{1,2}[ck]/i.exec(p[j]);
            if (!m) continue;
            le(em[j] + m[0].length);
            j = p.length; // o resto do segmento é o interior: um interpretador lá dentro lê-se na volta seguinte
          }
          i = j - 1;
        } else if (PS.test(nome)) {
          // powershell, pwsh: o resto depois de `-Command` (ou um prefixo: `-c`, `-com`), ou o primeiro argumento sem opção (`powershell "…"`);
          // depois de `-File` vêm os argumentos do script, e `-EncodedCommand` não se lê (limite declarado). Um texto entre aspas depois de uma
          // opção que pode levar um valor (`-ExecutionPolicy "Bypass"`) lê-se também como comando.
          let valor = false;
          for (let j = i + 1; j < p.length; j++) {
            const x = p[j], v = x.toLowerCase();
            if (/^-(?:f|fi|fil|file|e|ec|en\w*)$/.test(v)) break;
            if (/^-(?:c|co|com|comm|comma|comman|command|cwa|commandwithargs)$/.test(v)) { le(em[j] + x.length); break; }
            if (x.startsWith('-')) { valor = !/^-(?:no\w*|sta|mta|l|login|i|interactive)$/.test(v); continue; }
            if (!valor) { le(em[j]); break; }
            if (x.startsWith('\u0001')) fora.push(desescapa(lit(x)));
            valor = false;
          }
          break; // o segmento inteiro já foi lido por este interpretador
        } else if (EVAL.test(nome)) {
          // eval, iex, Invoke-Expression: os argumentos são o comando (as opções do cmdlet saem: `Invoke-Expression -Command "…"`)
          let j = i + 1;
          while (j < p.length && p[j].startsWith('-')) j++;
          if (j < p.length) le(em[j]);
          break;
        }
      }
    }
  }
  return fora.filter(Boolean);
}
// O comando e, recursivamente, o interior de cada embrulho (até quatro níveis, como no leitor comum), em cada leitura das aspas: [{ t, q }]. Os
// corpos de heredoc e os here-strings saem; a linha que abre um heredoc fica.
function lidos(comando, fundo = 0, vistos = new Set(), fora = []) {
  // uma linha continuada (`\` no bash, crase no PowerShell) lê-se das duas maneiras, partida e junta: a união só aperta
  const base = semHereStrings(semCorposDeHeredoc(comando)), junta = base.replace(/[\\\x60]\r?\n/g, ' ');
  for (const cmd of junta === base ? [base] : [base, junta]) {
    if (vistos.has(cmd)) continue;
    vistos.add(cmd);
    for (const aspas of leituras(cmd)) {
      const q = [], o = [];
      const t = cmd.replace(aspas, (m) => { o.push(m); return `\u0001${q.push(m.slice(1, -1)) - 1}\u0001`; });
      fora.push({ t, q });
      if (fundo < 4) for (const interior of embrulhados(t, q, o)) lidos(interior, fundo + 1, vistos, fora);
    }
  }
  return fora;
}

// `git replace` e `git hash-object -w` num segmento. O git conta em posição de comando: no início do segmento; depois de `(`, de uma crase ou de `=`
// (`$(git …)`, `$x = git …`); depois de uma palavra reservada da shell (`if`, `then`, `else`, `elif`, `while`, `until`, `do`, `!`, `time`) ou do
// padrão de um `case` (`a) git …`); com variáveis de ambiente à frente (`X=1 git …`, `X="1" git …`) e com o caminho do executável, com ou sem aspas.
// Entre o git e o subcomando passam as opções globais, uma expansão (`$OPCOES`) e os redirecionamentos, que a shell aceita em qualquer sítio da
// linha (`git replace >/dev/null A B` cria a substituição). As opções da tabela levam o valor na palavra seguinte (medido no git 2.51, salvo
// `--exec-path` e `--super-prefix`, que vêm da leitura da ronda 1); leem-se das duas maneiras, com e sem o valor, e basta uma dar o subcomando.
const RESERVADAS = new Set(['if', 'then', 'else', 'elif', 'while', 'until', 'do', '!', 'time', 'coproc']);
const GIT_COM_VALOR = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--attr-source', '--config-env', '--exec-path', '--super-prefix']);
const E_GIT = /(?:^|[\\/])git(?:\.exe)?$/i;
function mexeNosObjetosNoSegmento(seg, q) {
  const p = palavras(seg), n = p.length;
  const lit = (x) => x.replace(MARCA_T, (_, i) => q[i]);
  // A tabela do segmento, da direita para a esquerda e só quando aparece um git em posição de comando: mexe[i] diz se a leitura das opções a partir
  // da palavra i chega a um `replace` que não é só listar (com argumentos e sem -l/--list/-h/--help: com eles o git sai com 129 e não cria nada) ou
  // a um `hash-object` com -w. Uma passagem, sem voltar atrás: cada palavra decide-se pelas duas seguintes.
  let mexe = null;
  const tabela = () => {
    const real = new Array(n).fill(true), m = new Array(n + 2).fill(false);
    for (let i = 0; i < n; i++) if (eRedirecionamento(p[i])) { real[i] = false; if (SO_OPERADOR.test(p[i]) && i + 1 < n) real[++i] = false; }
    let args = 0, lista = false, grava = false; // o que há da palavra i + 1 até ao fim
    for (let i = n - 1; i >= 0; i--) {
      const v = lit(p[i]), a = real[i] ? semFechos(v) : '';
      if (!real[i]) m[i] = m[i + 1];
      else if (/^[-$]/.test(v)) m[i] = m[i + 1] || (GIT_COM_VALOR.has(v) && m[i + 2]);
      else { const s = a.toLowerCase(); m[i] = s === 'replace' ? args > 0 && !lista : s === 'hash-object' && grava; }
      if (a) args++;
      lista ||= /^(?:-l|--list|-h|--help)$/.test(a);
      grava ||= /^-[a-zA-Z]*w[a-zA-Z]*$/.test(a);
    }
    return m;
  };
  const perigo = (i) => (mexe ??= tabela())[i + 1];
  let pos = true, prof = 0, tempo = false;
  for (let i = 0; i < n; i++) {
    const x = p[i];
    if (eRedirecionamento(x)) { if (SO_OPERADOR.test(x)) i++; continue; } // `2>/dev/null git replace A B`: não muda a posição de comando
    let ini = -1; // onde a palavra volta a abrir posição de comando: depois de `(`, de uma crase, de `=` ou de um `)` que não fecha nada
    for (let c = 0; c < x.length; c++) {
      const ch = x[c];
      if (ch === '(') { prof++; ini = c; } else if (ch === '\x60' || ch === '=') ini = c; else if (ch === ')') { if (prof > 0) prof--; else ini = c; }
    }
    if (x.endsWith(')') && (i === 0 || p[i - 1] === 'in')) ini = x.length - 1; // `(a) git …`: o padrão de um `case` entre parênteses
    const w = ini < 0 ? x : x.slice(ini + 1), emPosicao = pos || ini >= 0, atribui = pos && /^\w+=/.test(x), depoisDeTime = tempo;
    pos = false; tempo = false;
    if (!w) { pos = true; continue; }
    if (!emPosicao) continue;
    const v = lit(w);
    if (E_GIT.test(v)) { if (perigo(i)) return true; continue; }
    const r = v.toLowerCase();
    if (RESERVADAS.has(r) || atribui || (depoisDeTime && r === '-p')) pos = true;
    tempo = r === 'time';
  }
  return false;
}
// antes de partir em palavras: `${X}` fica `$X` (as chavetas partem os segmentos) e um redirecionamento colado à palavra anterior solta-se dela
// (`git replace>/dev/null A B` é `git replace >/dev/null A B`; um número colado ao `>` é o descritor e fica)
const soltaRedirecionamentos = (t) => t.replace(/\$\{(\w+)\}/g, '$$$1').replace(/([^\s\d*&<>|])(&?[<>])/g, '$1 $2');
const mexeNosObjetos = (lido) => lido.some(({ t, q }) => soltaRedirecionamentos(t).split(PARTE_COM_CHAVES).some((s) => mexeNosObjetosNoSegmento(s, q)));
// caminho quente: sem `replace` nem `hash-object` no comando (lido sem as aspas e os escapes que os podem partir) não se lê mais nada
const PISTA_DE_OBJETOS = (cmd) => /replace|hash-object/i.test(cmd.replace(/["'\x60\\^]/g, ''));
export function eMexeNosObjetos(comando) {
  const cmd = String(comando);
  return PISTA_DE_OBJETOS(cmd) && mexeNosObjetos(lidos(cmd));
}

// <pasta do git>/forge/** e <pasta do git>/forge-vereditos/**, nas grafias que o NTFS resolve para elas (ronda 2 da crítica: `.git\forge.\…` e
// `.git/forge::$INDEX_ALLOCATION/…` escreviam lá dentro, medido em disco). Em cada segmento do caminho saem o sufixo de fluxo (`forge::$INDEX_ALLOCATION`,
// `a.json::$DATA`) e os pontos e espaços do fim (`forge.`, `.git `); `git~1` e `forge-~1` são os nomes curtos 8.3. `.` e `..` ficam como estão.
const PAR_DE_PROVA = /(?:^|\/)(?:\.git|git~\d+)\/forge(?:-vereditos|-~\d+)?(?:\/|$)/i;
const PAR_COM_BARRA = /(?:^|\/)(?:\.git|git~\d+)\/forge(?:-vereditos|-~\d+)?\//i;
function semGrafiasDoNtfs(s, i) {
  if (s === '.' || s === '..') return s;
  let x = i === 0 && /^[a-z]:/i.test(s) ? s.slice(2) : s; // a letra da unidade (`C:.git` é relativo à unidade)
  const d = x.indexOf(':');
  if (d >= 0) x = x.slice(0, d);
  let f = x.length;
  while (f > 0 && (x[f - 1] === '.' || x[f - 1] === ' ')) f--;
  return x.slice(0, f);
}
const FLUXO = /:(?:\$i30)?:\$(?:index_allocation|data)/gi;
const semGrafias = (caminho) => String(caminho).split(/[\\/]+/).map(semGrafiasDoNtfs).join('/');
// a pista barata antes de normalizar: um segmento que começa pela pasta do git seguido de um que começa por `forge`
const PISTA_DO_PAR = /(?:^|[\\/:])(?:\.git|git~\d+)[^\\/]*[\\/]+forge/i;
const naPastaDeProva = (caminho) => PISTA_DO_PAR.test(caminho) && PAR_DE_PROVA.test(semGrafias(caminho));
// Os comandos que escrevem: os do checkpoint-a-mao (ESCREVE) e os que copiam, movem, apagam, criam, descarregam ou extraem. O `sed -i` lê-se por
// palavras, porque a expressão do ESCREVE para ele (`\bsed\b(?:\s+\S+)*?\s+-i`) custa o quadrado do número de palavras.
const ESCREVE_FICHEIROS = new RegExp('(?:^|[\\s({])(?:add-content|ac|set-content|sc|out-file|tee-object|tee|clear-content|clc|cp|mv|rm|ln|dd|install|rsync|touch|truncate|mkdir|md|rmdir|rd'
  + '|mklink|xcopy|robocopy|copy-item|cpi|copy|move-item|mi|move|new-item|ni|remove-item|ri|del|erase|rename-item|rni|ren|curl|wget|tar|unzip|invoke-webrequest|iwr|invoke-restmethod|irm'
  + '|expand-archive)(?=\\s|$)|\\[(?:system\\.)?io\\.(?:file|directory)\\]::(?:append|write|copy|move|delete|create|open|replace)\\w*', 'i');
const SED = /\bsed\b/i;
// `-i`, `-ni`, `-i.bak`, `--in-place`: um grupo de letras com `i` que acaba numa fronteira de palavra (o `(?:-[a-z]*i[a-z]*)\b` da base, sem retrocesso)
const noSitio = (x) => { const m = /^-([a-z]*)(.?)/i.exec(x); return /^--in-place\b/i.test(x) || (!!m && m[1].toLowerCase().includes('i') && !/[0-9_]/.test(m[2])); };
function escreveFicheiros(s, p) {
  if (ESCREVE_FICHEIROS.test(s)) return true;
  const i = p.findIndex((x) => SED.test(x));
  return i >= 0 && p.some((x, j) => j > i && noSitio(x));
}
// sem os espaços e os parênteses ou chavetas das pontas; dois ciclos, e não `[\s)}]+$`, que é quadrático
function semPontas(s) {
  let a = 0, b = s.length;
  while (a < b && /[\s({]/.test(s[a])) a++;
  while (b > a && /[\s)}]/.test(s[b - 1])) b--;
  return s.slice(a, b);
}
// código passado na linha de comando a um interpretador (o valor entre aspas de -e, -c, -p, -r, --eval, --print, …) que traz a pasta num texto literal
const CODIGO_INLINE = /(?:^|\s)(?:-[A-Za-z]*[ecEpr]|--(?:eval|print|command|execute))(?:\s+|=)\u0001(\d+)\u0001/g;
const LITERAL = /['"\x60]((?:[^'"\x60\s]| +(?=[\\/]))+)/g; // um espaço só conta colado à barra seguinte (`forge /`): o resto é texto corrido
const literalComPasta = (codigo) => { for (const m of codigo.matchAll(LITERAL)) if (PAR_COM_BARRA.test(semGrafias(m[1]))) return true; return false; };
// Em cada leitura das aspas e em cada interior de um embrulho: o destino de um `>`/`>>`, um argumento de um comando que escreve, copia, move ou
// apaga, ou um texto literal dentro de código inline cai numa das duas pastas. O caminho resolve-se com as variáveis atribuídas no próprio comando
// (`$f = '…'`, `f=…`) e com o diretório onde o segmento corre (o cwd e os `cd` anteriores): `cd .git && echo x > forge/provas-e2e/a.json` conta.
// Um texto corrido entre aspas (com palavras separadas por espaços e sem ser um caminho absoluto) não é um caminho: uma frase que cita a pasta passa.
function escreveNasPastas(t, q, cwd) {
  const vars = new Map();
  const expande = (x) => x.replace(MARCA_T, (_, i) => q[i]).replace(/\$\{?(\w+)\}?/g, (m, n) => vars.get(n) ?? m);
  let dir = cwd, dentro = naPastaDeProva(cwd); // dir null: não se sabe (um `cd` com expansão, um `popd`); dentro: o diretório já é uma das pastas
  const protegido = (palavra) => {
    const x = expande(palavra);
    if (/\s[^\s\\/]/.test(x) && !/^(?:[a-z]:)?[\\/]/i.test(x)) return false;
    // o caminho só se resolve contra o diretório quando pode lá cair: o diretório já é uma das pastas, ou a palavra traz `forge`
    return naPastaDeProva(x) || (dir !== null && (dentro || /forge/i.test(x)) && naPastaDeProva(resolve(dir, noWin(x))));
  };
  return t.split(PARTE).some((bruto) => {
    const lido = bruto.replace(/\(\s*(?:get-content|gc|cat|type)\b[^()]*\)/gi, ' '); // `Set-Content out.txt (Get-Content <prova>)` só lê
    const s = semPontas(lido);
    const atrib = s.match(/^\$?(\w+)\s*=\s*(\S+)$/);
    if (atrib) { vars.set(atrib[1], expande(atrib[2])); return false; }
    const cd = s.match(CD);
    if (cd) {
      const x = expande(cd[1]).replace(FLUXO, ''); // o `$` de um sufixo de fluxo não é uma expansão
      dir = /[$\x60%*?]|^[-~]/.test(x) ? null : isAbsolute(noWin(x)) ? resolve(noWin(x)) : dir === null ? null : resolve(dir, noWin(x));
      if (dir !== null && dir.length > 4096) dir = null; // mais comprido do que um caminho pode ser: não se segue (e cada `cd` a mais custava o caminho inteiro)
      dentro = dir !== null && naPastaDeProva(dir);
      return false;
    }
    if (/^popd(?=\s|$)/i.test(s)) { dir = null; dentro = false; return false; }
    const p = palavras(s);
    return [...s.matchAll(/>>?\|?\s*(\S+)/g)].some((m) => protegido(m[1]))
      || (escreveFicheiros(s, p) && (p.some(protegido) || s.split(/[\s,():=]+/).some(protegido))) // a palavra inteira (`.git::$INDEX_ALLOCATION/forge/…`) e as suas partes
      || [...s.matchAll(CODIGO_INLINE)].some((m) => literalComPasta(q[m[1]]));
  });
}
export function eEscreveNasPastasDeProva(comando, cwd) {
  return lidos(String(comando)).some(({ t, q }) => escreveNasPastas(t, q, cwd));
}
const raizDeConfianca = {
  nome: 'raiz-de-confianca',
  // caminho quente (ADR-0019): sem `agent_id`, ou sem a pista de um dos dois lados no comando ou no cwd, não se lê mais nada
  testaTudo: (cmd, ctx) => {
    if (!ctx?.agente) return false;
    const onde = `${cmd}\n${ctx.cwd}`;
    const objetos = PISTA_DE_OBJETOS(cmd), pastas = /(?:\.git(?!\w)|git~\d)/i.test(onde) && /forge/i.test(onde);
    if (!objetos && !pastas) return false;
    const lido = lidos(cmd);
    return (objetos && mexeNosObjetos(lido)) || (pastas && lido.some(({ t, q }) => escreveNasPastas(t, q, ctx.cwd)));
  },
  testaFicheiro: (caminho, ctx) => !!ctx?.agente && (naPastaDeProva(caminho) || naPastaDeProva(resolve(ctx.cwd, noWin(caminho)))),
  msg: (_, ctx) => `${ME} está num subagente (${ctx.agente.tipo ?? 'sem agent_type'}) e este comando mexe no que a verificação lê do clone: \`git replace\` e \`git hash-object -w\` trocam ou `
    + 'gravam objetos do git sem passar por um commit, e as pastas `.git/forge/` (provas E2E) e `.git/forge-vereditos/` (vereditos do revisor) só se escrevem pelos scripts do Forge. '
    + 'A prova E2E gera-se a correr o spec, com `node forge/motor/prova-e2e.mjs <ticket> <suite>`, ou indica-se o `ci_run` da CI no registo de entrega. O veredito assinado pelo revisor '
    + 'entra com `node forge/motor/risco.mjs aceitar <destino> <origem> <veredito.json>`, que confere a assinatura. Ler passa (`git replace -l`, `git cat-file -p`, `git hash-object` sem -w, '
    + '`cat` e `ls` dessas pastas). Se o trabalho pede mesmo outra coisa aí, diga-o ao orquestrador em vez de contornar.',
};

// 3. `git push` de um commit `fix` que não toca em nenhum teste, lint ou checagem e não diz que checagem já apanha o bug (`Checagem: <caminho>` no corpo):
//    cada bug vira uma checagem (projeto anterior D-0108, método da Lauren Tan). Lê os commits por enviar do diretório de cada push, numa só chamada ao git.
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

// Frase dos consumidores ao lançar o implementador (T8; caso de origem: banco2/RESULTADOS-CONDICOES.md, 14/12: no Haiku, a frase no pedido
//    deu 45/48 vs 3/48–8/48 sem ela; no guia do agente deu 4/48–6/48). Dispara apenas quando `tool_name === 'Agent'` (ou `invoke_subagent`
//    traduzido pelo portao-agy.mjs) e `subagent_type` ou `role` identifica o implementador (`/\b(?:desenvolvedor|implementador)\b/i`).
const FRASE_CONSUMIDORES = 'Lê o contrato e os consumidores afetados (os módulos que usam o que vais mudar) antes de alterar código. Preserva os comportamentos existentes.';
const ALVO_IMPLEMENTADOR = /\b(?:desenvolvedor|implementador)\b/i;
const fraseConsumidoresImplementador = {
  nome: 'frase-consumidores-implementador',
  testaAgente: (inp) => {
    const sub = String(inp?.subagent_type ?? '').trim();
    const role = String(inp?.role ?? '').trim();
    const papel = ALVO_IMPLEMENTADOR.test(sub) ? sub : ALVO_IMPLEMENTADOR.test(role) ? role : '';
    if (!papel) return false;
    const pedido = String(inp?.prompt ?? '').replace(/\r\n/g, '\n').trimEnd();
    return pedido.endsWith(FRASE_CONSUMIDORES) ? false : { papel };
  },
  msg: ({ papel }) => `${ME} ao lançar o subagente implementador (${papel}), o pedido tem de terminar literalmente com a frase dos consumidores `
    + '(sem ela o acerto caiu de 45/48 para 3/48–8/48 em banco2/RESULTADOS-CONDICOES.md). Acrescente esta frase no fim do prompt:\n'
    + FRASE_CONSUMIDORES,
};

// A ordem é a do decide do projeto anterior (o checkpoint primeiro; os volumes antes do prune). As ranhuras dos outros pacotes entram entre elas no motor.
export const REGRAS = { checkpointAMao, apagarDados, pruneRedes, matarPeloNome, gitSemHooks, deitarForaTrabalho, mergeEmLote, principalSoOrquestrador, raizDeConfianca, fraseConsumidoresImplementador, fixSemChecagem: fixSemChecagemRegra };
export { semTextos };
