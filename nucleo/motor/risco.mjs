// F6. A política vem do destino já revisado. O implementador não escolhe a chave confiável.
import { execFileSync, spawnSync } from 'node:child_process';
import { createPublicKey, verify } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, posix, join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// --no-replace-objects: a política, o histórico e os testes protegidos leem-se dos objetos reais do commit. Sem isto, um
// `git replace` feito no clone troca o conteúdo lido sem mudar nenhum SHA (caso de origem: revisão de 13/12, achado C1).
const git = (cwd,...args) => execFileSync('git',['--no-replace-objects',...args],{cwd,encoding:'utf8',windowsHide:true,
  maxBuffer:64*1024*1024,env:{...process.env,GIT_NO_REPLACE_OBJECTS:'1'}}).trimEnd();
const grafia = f => posix.normalize(f.replaceAll('\\','/')).replace(/\/+$/,'').toLowerCase();
const normal = s => (s ? grafia(s) : '').replace(/(^|\/)\./g,'$1․');
const politica = 'forge.risco.json';
export const NOTES_REF = 'refs/notes/forge-vereditos';
// O núcleo crítico por construção (T5a, critério V1; caso de origem: revisão independente de 13/12, achado A4, risco-repro F-autoprotecao). O
// verificador não se protegia: um ticket que mudasse forge/motor/risco.mjs, forge.config.json ou forge/suites.json seguia o fluxo rápido, sem
// revisor, e a verificação seguinte já corria o código alterado. Estes caminhos contam sempre como o cenário «mudança do verificador» quando o
// destino tem política, diga ela o que disser. Sem forge.risco.json no destino não há chave contra a qual assinar e o controlo continua desligado.
// É a única cópia da lista: a docs/confiabilidade.md cita-a e um teste confere que a cita inteira.
export const NUCLEO_CRITICO = ['forge/motor/**', 'forge/portao/**', 'forge/suites.json', 'forge/mapa-suites.json', 'forge.config.json', '.github/workflows/**'];
const VERIFICADOR = 'mudança do verificador';
const texto = x => typeof x === 'string' && x.trim().length > 0;
const fluxos = ['rapido','padrao','completo','critico'];
const identidade = x => x.trim().normalize('NFKC').toLowerCase();

function caminhoDeAceitacao(f) {
  return texto(f) && f.trim() === f && !/[\\:*?\[\]\x00-\x1f]/.test(f) &&
    f.split('/').every(parte => !['', '.', '..', '.git'].includes(parte.toLowerCase()));
}

function caminhoDePolitica(g) {
  return texto(g) && g.trim() === g && !/[\\\x00-\x1f\x7f]/.test(g) &&
    g.split('/').every(parte => parte !== '' && parte !== '.' && parte !== '..');
}

export function validar(p) {
  if (!Array.isArray(p?.criticos) || !p.criticos.length || p.criticos.some(c =>
    !texto(c?.cenario) || !Array.isArray(c.caminhos) || !c.caminhos.length || !c.caminhos.every(caminhoDePolitica)) ||
    new Set(p.criticos.map(c=>c.cenario)).size!==p.criticos.length) throw Error('política de cenários incompleta');
  for (const regra of p.criticos) {
    if (!Object.hasOwn(regra, 'testes_aceitacao')) continue;
    const testes = regra.testes_aceitacao;
    if (!Array.isArray(testes) || !testes.length || !testes.every(caminhoDeAceitacao) ||
        new Set(testes).size !== testes.length) {
      throw Error('testes_aceitacao exige caminhos relativos de ficheiros, sem padrões ou duplicatas');
    }
  }
  if (Object.hasOwn(p, 'revisor') && (!texto(p.revisor) || /[\x00-\x1f\x7f]/.test(p.revisor))) {
    throw Error('revisor deve identificar o responsável pela chave em uma única linha');
  }
  if (!texto(p.chave) || !p.chave.startsWith('-----BEGIN PUBLIC KEY-----') || createPublicKey(p.chave).asymmetricKeyType!=='ed25519')
    throw Error('política exige chave pública Ed25519 do revisor');
  return p;
}
function afetaCodigo(regra, arquivo) {
  return regra.caminhos.some(glob => posix.matchesGlob(normal(arquivo), normal(glob)));
}
const ePolitica = f => grafia(f) === politica;
// uma pasta da lista trocada por um ficheiro, um link ou um submódulo aparece no diff com o caminho da própria pasta, sem nada por baixo
const PASTAS_DO_NUCLEO = NUCLEO_CRITICO.filter(g => g.endsWith('/**')).map(g => g.slice(0,-3));
const eNucleo = f => PASTAS_DO_NUCLEO.includes(grafia(f)) || afetaCodigo({caminhos: NUCLEO_CRITICO}, grafia(f));

export function decidir(tipo,arquivos,p) {
  if (!fluxos.includes(tipo)) throw Error('escolha '+fluxos.join('|'));
  const cenarios = p.criticos.filter(c => arquivos.some(f =>
    (f && c.testes_aceitacao?.some(t => grafia(t) === grafia(f))) || afetaCodigo(c, f))).map(c => c.cenario);
  // { criticos: [] } é o projeto sem política (o `rota` passa-o quando o ficheiro não existe; uma política válida tem sempre cenários)
  if (p.criticos.length && !cenarios.includes(VERIFICADOR) && arquivos.some(eNucleo)) cenarios.push(VERIFICADOR);
  if (arquivos.some(ePolitica)) cenarios.push('mudança da política');
  const fluxo=cenarios.length ? 'critico' : tipo;
  const etapas = {
    rapido:['reproduzir','corrigir','testar','revisar'],
    padrao:['especificar','implementar','testar','validar'],
    completo:['esclarecer','planejar','prototipar se houver interface','decompor','implementar','integrar','verificar'],
    critico:['identificar risco','definir recuperação','planejar','implementar','integrar','comparar antes/depois','aprovar','confirmar saúde']
  };
  return {fluxo,cenarios,etapas:etapas[fluxo]};
}
const sha=(raiz,x)=>git(raiz,'rev-parse','--verify','--end-of-options',x+'^{commit}');
// A política de um commit, lida dos objetos reais e validada; null quando esse commit não a tem. Um git que falha ou uma política inválida lançam:
// quem chama nunca os lê como «sem política».
function politicaEm(raiz, a, confirmada = false) {
  if(!confirmada && !git(raiz,'ls-tree','--name-only',a,'--',politica))return null;
  return validar(JSON.parse(git(raiz,'show',a+':'+politica).replace(/^\uFEFF/,''))); // BOM do PowerShell 5.1 (M3)
}
// Os cenários críticos que cada ficheiro toca segundo a política do destino: devolve f → [cenários], ou null quando o destino não tem política.
// A evidência E2E (entrega-e2e.mjs) usa-a para saber onde a prova local não basta.
export function cenariosNoDestino(raiz,destino) {
  const p=politicaEm(raiz,sha(raiz,destino));
  return p && (f=>decidir('padrao',[f],p).cenarios);
}
function gitBruto(cwd, ...args) {
  return spawnSync('git', ['--no-replace-objects', ...args], {
    cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, GIT_NO_REPLACE_OBJECTS: '1' },
  });
}
function eAncestral(raiz, anc, desc) {
  const r = gitBruto(raiz, 'merge-base', '--is-ancestor', anc, desc);
  if (r.status === 0 && !r.error) return true;
  if (r.status === 1 && !r.error) return false;
  throw Error((r.error?.message || r.stderr || `git merge-base falhou (${r.status})`).trim());
}
function contexto(raiz,destino,origem,opcoes={},politicaConfirmada=false) {
  const a=sha(raiz,destino),b=sha(raiz,origem);
  const p=politicaEm(raiz,a,politicaConfirmada && a===destino);
  if(!p)return {a,b,m:null,herancaPrincipal:false,arquivos:[],p:null};
  let m=null,herancaPrincipal=false,arquivos;
  if (texto(opcoes?.principal)) {
    m=sha(raiz,opcoes.principal);
    if (m!==a && eAncestral(raiz,m,b) && !eAncestral(raiz,m,a)) {
      const mt=gitBruto(raiz,'merge-tree','--write-tree','--no-messages',a,m);
      const tAM=mt.status===0 && !mt.error ? (mt.stdout||'').trim().split(/\r?\n/)[0]?.trim()??'' : '';
      if (/^[0-9a-f]{40,64}$/.test(tAM)) {
        arquivos=git(raiz,'diff','--no-renames','--name-only','-z',tAM,b).split('\0').filter(Boolean);
        herancaPrincipal=true;
      }
    }
  }
  arquivos ??= git(raiz,'diff','--no-renames','--name-only','-z',a+'...'+b).split('\0').filter(Boolean);
  return {a,b,m,herancaPrincipal,arquivos,p};
}
const IMPORTA_REL = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)['"](\.[^'"]*)['"]/g;
const IMPORTA_MOD_REL = /(?:^|[;\r\n])\s*from\s+(\.+)([\w.]*)\s+import\b/gm;

function listaImportada(conteudo, inicio) {
  let i = inicio;
  while (i < conteudo.length && (conteudo[i] === ' ' || conteudo[i] === '\t')) i++;
  let bloco = '';
  if (conteudo[i] === '(') {
    i++;
    while (i < conteudo.length && conteudo[i] !== ')') {
      if (conteudo[i] === '#') {
        while (i < conteudo.length && conteudo[i] !== '\n') i++;
      } else {
        bloco += conteudo[i++];
      }
    }
  } else {
    while (i < conteudo.length) {
      const ch = conteudo[i];
      if (ch === '#') {
        while (i < conteudo.length && conteudo[i] !== '\r' && conteudo[i] !== '\n') i++;
        break;
      }
      if (ch === '\\') {
        if (conteudo[i + 1] === '\r' && conteudo[i + 2] === '\n') { i += 3; bloco += ' '; continue; }
        if (conteudo[i + 1] === '\n') { i += 2; bloco += ' '; continue; }
      }
      if (ch === '\r' || ch === '\n' || ch === ';') break;
      bloco += ch;
      i++;
    }
  }
  const itens = [];
  for (const parte of bloco.split(',')) {
    const item = parte.trim().split(/\s+as\s+/)[0].trim();
    if (/^[A-Za-z_]\w*$/.test(item)) itens.push(item);
  }
  return itens;
}

function* importsRelativos(conteudo) {
  for (const m of conteudo.matchAll(IMPORTA_REL)) {
    const rel = m[1].split(/[?#]/)[0];
    if (rel) yield rel;
  }
  for (const m of conteudo.matchAll(IMPORTA_MOD_REL)) {
    const pontos = m[1], mod = m[2].split('.').filter(Boolean).join('/');
    const subida = pontos.length === 1 ? '.' : Array(pontos.length - 1).fill('..').join('/');
    const base = mod ? `${subida}/${mod}` : subida;
    yield base;
    for (const item of listaImportada(conteudo, m.index + m[0].length)) yield `${base}/${item}`;
  }
}

function testesProtegidos({ a, b, arquivos, p }, raiz, cenarios) {
  const testes = new Set();
  const ativas = p.criticos.filter(regra => cenarios.includes(regra.cenario) && regra.testes_aceitacao);
  if (ativas.length) {
    const arvoreDestino = new Map();
    for (const caminho of git(raiz, 'ls-tree', '-r', '--name-only', '-z', a).split('\0').filter(Boolean)) {
      const k = grafia(caminho);
      if (!arvoreDestino.has(k)) arvoreDestino.set(k, caminho);
    }
    const chavesDestino = [...arvoreDestino.keys()].sort();
    const resolveNaArvore = (base) => {
      if (arvoreDestino.has(base)) return base;
      if (base === '.') return chavesDestino.find(c => /^(?:index|__init__)\.[\w-]+$/.test(c));
      return chavesDestino.find(c => c.startsWith(`${base}.`) && /^\.[\w-]+$/.test(c.slice(base.length)))
        ?? chavesDestino.find(c => c.startsWith(`${base}/`) && /^\/(?:index|__init__)\.[\w-]+$/.test(c.slice(base.length)));
    };
    const cacheBlobs = new Map();
    const lerNaArvore = (k) => {
      if (cacheBlobs.has(k)) return cacheBlobs.get(k);
      const original = arvoreDestino.get(k);
      let conteudo = '';
      if (original) {
        try { conteudo = git(raiz, '--literal-pathspecs', 'show', `${a}:${original}`); } catch { conteudo = ''; }
      }
      cacheBlobs.set(k, conteudo);
      return conteudo;
    };
    for (const regra of ativas) {
      const lista = regra.testes_aceitacao;
      const listaNorm = new Set(lista.map(grafia));
      const apoiosSet = new Set();
      const visitados = new Set();
      const fila = [];
      for (const t of listaNorm) {
        if (arvoreDestino.has(t) && !visitados.has(t)) {
          visitados.add(t);
          fila.push(t);
        }
      }
      while (fila.length) {
        const atual = fila.pop();
        for (const rel of importsRelativos(lerNaArvore(atual))) {
          const base = grafia(posix.join(posix.dirname(atual), rel));
          const alvo = resolveNaArvore(base);
          if (!alvo || visitados.has(alvo)) continue;
          visitados.add(alvo);
          if (!afetaCodigo(regra, alvo)) {
            apoiosSet.add(alvo);
            fila.push(alvo);
          }
        }
      }
      const protegidos = new Set([...listaNorm, ...apoiosSet]);
      const mudouTesteOuApoio = arquivos.some(f => f && protegidos.has(grafia(f)));
      if (mudouTesteOuApoio && arquivos.some(f => f && !protegidos.has(grafia(f)) && afetaCodigo(regra, f))) {
        throw Error('o ticket alterou código e teste de aceitação do mesmo cenário: ' + regra.cenario);
      }
      for (const f of lista) testes.add(f);
    }
  }
  for (const f of testes) {
    for (const ref of [a, b]) {
      const entrada = git(raiz, '--literal-pathspecs', 'ls-tree', '-z', ref, '--', f);
      if (!/^100(644|755) blob /.test(entrada)) throw Error('teste de aceitação ausente ou inválido: ' + f);
    }
  }
  return [...testes];
}

function pedido(ctx, raiz) {
  const {a,b,arquivos,p} = ctx;
  if (!p) throw Error('configure '+politica+' no destino');
  const {cenarios}=decidir('padrao',arquivos,p);
  const testes = testesProtegidos(ctx, raiz, cenarios);
  return {destino:a,origem:b,revisor:p.revisor ?? '',...(testes.length ? {testes_aceitacao:testes} : {}),
    resultados:cenarios.map(cenario=>({cenario,antes:'',depois:'',resultado:''}))};
}
function identidadeCommit(raiz) {
  try {
    git(raiz, 'var', 'GIT_COMMITTER_IDENT');
    return [];
  } catch {
    return ['-c', 'user.name=Forge', '-c', 'user.email=forge@example.invalid'];
  }
}

function gravarNote(raiz, b, conteudo) {
  execFileSync('git', ['--no-replace-objects', '-c', 'commit.gpgsign=false', ...identidadeCommit(raiz), 'notes', `--ref=${NOTES_REF}`, 'add', '-f', '-m', conteudo, b], {
    cwd: raiz, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env: { ...process.env, GIT_NO_REPLACE_OBJECTS: '1' },
  });
}

function lerNote(raiz, b) {
  try {
    return execFileSync('git', ['--no-replace-objects', 'notes', `--ref=${NOTES_REF}`, 'show', b], {
      cwd: raiz, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
      maxBuffer: 64 * 1024 * 1024, env: { ...process.env, GIT_NO_REPLACE_OBJECTS: '1' },
    }).trimEnd();
  } catch {
    return null;
  }
}

export function desafio(raiz,destino,origem,opcoes={}) {return pedido(contexto(raiz,destino,origem,opcoes), raiz);}
export function verificar(raiz,destino,origem,externo=null,opcoes={}) {
  // Na pré-entrega os identificadores já foram resolvidos. Um erro de Git nunca dispensa a política.
  const eSha = /^[0-9a-f]{40,64}$/.test(destino);
  if (eSha && !git(raiz,'ls-tree','--name-only',destino,'--',politica)) return;
  const ctx=contexto(raiz,destino,origem,opcoes,eSha);
  if(!ctx.p)return;
  const {a,b,p,m,herancaPrincipal}=ctx, esperado=pedido(ctx, raiz);
  if (!esperado.resultados.length)return;
  if (git(raiz,'merge-base',a,b)!==a)throw Error('atualize a origem com o destino antes da verificação independente');
  const pasta=resolve(raiz,git(raiz,'rev-parse','--git-common-dir'),'forge-vereditos');
  const f=join(pasta,a+'-'+b+'.json');
  let conteudo;
  if (externo) {
    conteudo = readFileSync(externo, 'utf8');
  } else if (existsSync(f)) {
    conteudo = readFileSync(f, 'utf8');
  } else {
    conteudo = lerNote(raiz, b);
    if (!conteudo) throw Error('falta prova independente da versão: '+esperado.resultados.map(x=>x.cenario).join(', '));
  }
  const {prova,assinatura}=JSON.parse(conteudo);
  if(prova?.destino!==a || prova.origem!==b) throw Error('prova de outra versão');
  if (!texto(assinatura)||!verify(null,Buffer.from(JSON.stringify(prova)),p.chave,Buffer.from(assinatura,'base64')))throw Error('assinatura inválida');
  if(!texto(prova.revisor) || !Array.isArray(prova.resultados) || prova.resultados.length!==esperado.resultados.length ||
     esperado.resultados.some(({cenario},i)=>{
       const r=prova.resultados[i];
       return r?.cenario!==cenario || !texto(r.antes)||!texto(r.depois)||r.resultado!=='PASS';
     })) throw Error('prova independente incompleta ou reprovada');
  if (p.revisor && identidade(prova.revisor) !== identidade(p.revisor)) {
    throw Error('identidade do revisor diverge da política do destino');
  }
  if (git(raiz, 'rev-parse', '--is-shallow-repository') !== 'false') {
    throw Error('obtenha o histórico completo para conferir a autoria da mudança e dos testes de aceitação');
  }
  const argsAutores = herancaPrincipal
    ? ['log', '--format=%an%n%ae%n%cn%n%ce', b, '--not', a, m]
    : ['log', '--format=%an%n%ae%n%cn%n%ce', a + '..' + b];
  const autores = git(raiz, ...argsAutores).split('\n').map(identidade);
  if (autores.includes(identidade(prova.revisor))) throw Error('o revisor consta como autor desta mudança (autor ou committer)');
  if (esperado.testes_aceitacao) {
    if (JSON.stringify(prova.testes_aceitacao) !== JSON.stringify(esperado.testes_aceitacao)) {
      throw Error('lista de testes de aceitação divergente do destino');
    }
    const historico = execFileSync('git', ['--no-replace-objects', '--literal-pathspecs', 'log', '--full-history', '--format=%an%n%ae%n%cn%n%ce',
      a, '--', ...esperado.testes_aceitacao], {
      cwd: raiz, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, GIT_NO_REPLACE_OBJECTS: '1' },
    }).replace(/\r?\n$/, '');
    const linhas = historico ? historico.split('\n') : [];
    const semAutor = !linhas.length || linhas.some((_, i) => i % 4 === 0 && (
      (!identidade(linhas[i]) && !identidade(linhas[i + 1] ?? '')) ||
      (!identidade(linhas[i + 2] ?? '') && !identidade(linhas[i + 3] ?? ''))
    ));
    if (semAutor || linhas.map(identidade).includes(identidade(prova.revisor))) {
      throw Error('revisor consta como autor de teste de aceitação (autor ou committer) ou autoria indisponível');
    }
  }
  if (externo) {
    mkdirSync(pasta, { recursive: true });
    writeFileSync(f, conteudo);
    gravarNote(raiz, b, conteudo);
  }
}

export function configurarIdentidadeAgente(raiz, { papel = 'implementador', nome, email } = {}) {
  if (typeof papel !== 'string' || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(papel)) {
    throw Error('papel inválido: use 1 a 40 minúsculas, dígitos ou hífen (a começar por letra ou dígito)');
  }
  const nomeBruto = nome === undefined ? `Forge (${papel})` : nome;
  if (typeof nomeBruto !== 'string' || !nomeBruto.trim() || /[\x00-\x1f\x7f<>]/.test(nomeBruto)) {
    throw Error('nome inválido para a identidade do agente');
  }
  const nomeLimpo = nomeBruto.trim();
  const emailBruto = email === undefined ? `forge-${papel}@forge.invalid` : email;
  if (typeof emailBruto !== 'string' || /[\x00-\x1f\x7f<>]/.test(emailBruto)) {
    throw Error('e-mail inválido para a identidade do agente');
  }
  const emailLimpo = emailBruto.trim();
  if (!/^[^\s@]+@[^\s@]+$/.test(emailLimpo)) {
    throw Error('e-mail inválido para a identidade do agente');
  }
  if (!texto(raiz)) {
    throw Error('identidade-agente exige uma worktree ligada para não alterar a identidade do checkout principal');
  }
  const worktree = resolve(raiz);
  if (!eRepoGit(worktree) || git(worktree, 'rev-parse', '--is-inside-work-tree') !== 'true') {
    throw Error('identidade-agente exige uma worktree ligada para não alterar a identidade do checkout principal');
  }
  const gitDir = resolve(worktree, git(worktree, 'rev-parse', '--git-dir'));
  const gitCommonDir = resolve(worktree, git(worktree, 'rev-parse', '--git-common-dir'));
  if (gitDir === gitCommonDir) {
    throw Error('identidade-agente exige uma worktree ligada para não alterar a identidade do checkout principal');
  }
  const fPolitica = join(worktree, politica);
  let pol = null;
  if (existsSync(fPolitica)) {
    pol = validar(JSON.parse(readFileSync(fPolitica, 'utf8').replace(/^\uFEFF/, '')));
  } else if (gitBruto(worktree, 'rev-parse', '--verify', '--quiet', 'HEAD').status === 0) {
    pol = politicaEm(worktree, 'HEAD');
  }
  if (pol?.revisor) {
    const rev = identidade(pol.revisor);
    if (identidade(nomeLimpo) === rev || identidade(emailLimpo) === rev) {
      throw Error('a identidade do agente não pode coincidir com o revisor da política');
    }
  }
  git(worktree, 'config', 'extensions.worktreeConfig', 'true');
  git(worktree, 'config', '--worktree', 'user.name', nomeLimpo);
  git(worktree, 'config', '--worktree', 'user.email', emailLimpo);
  return { worktree, papel, nome: nomeLimpo, email: emailLimpo };
}

// Experimento optativo. Não substitui a política do destino na pré-entrega.
function brief(modo, fluxo, [natureza, ...arquivos], politicaLocal) {
  if (!['integral','seletivo'].includes(modo) ||
      !['funcionalidade','correcao','migracao','refatoracao'].includes(natureza)) {
    throw Error('brief <integral|seletivo> <fluxo> <funcionalidade|correcao|migracao|refatoracao> <arquivos...>');
  }
  const caminhos = arquivos.map(f => typeof f === 'string' ? f.replaceAll('\\','/').replace(/^\.\//,'') : '');
  if (!caminhos.length || !caminhos.every(caminhoDeAceitacao)) {
    throw Error('informe caminhos relativos exatos dos arquivos do ticket');
  }
  const rota = decidir(fluxo,caminhos,politicaLocal);
  const tdd = modo === 'integral' || natureza !== 'funcionalidade' || rota.fluxo === 'critico';
  const instrucoes = [
    'Implemente somente o ticket. Leia o contrato e os consumidores afetados. Preserve os comportamentos existentes.',
    'Escreva testes de comportamento pela interface pública. Cubra um limite e um caso de erro aplicável.',
    tdd ? 'Use TDD. Confirme uma falha esperada do teste antes de editar o código. Implemente o mínimo e refatore em ciclos curtos.'
        : 'A ordem de escrita é livre. Execute os testes antes de entregar.',
    'Respeite os critérios externos e as regras do projeto. Informe testes executados e lacunas. Não aprove a própria entrega.',
    ...(['completo','critico'].includes(rota.fluxo) ? ['Exija verificação independente da integração.'] : []),
    ...(rota.fluxo === 'critico' ? ['Compare antes e depois, verifique a recuperação e aguarde aprovação independente.'] : [])
  ].join(' ');
  return {...rota,modo,natureza,tdd,instrucoes};
}

function extrairOpcoes(argv) {
  const args = [];
  let raizArg = null;
  let principal = null;
  const opcoesIdentidade = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--raiz') {
      if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) throw Error('informe o diretório após --raiz');
      raizArg = resolve(argv[++i]);
    } else if (argv[i] === '--principal') {
      if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) throw Error('informe a referência após --principal');
      principal = argv[++i];
    } else if (argv[i] === '--papel') {
      if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) throw Error('informe o valor após --papel');
      opcoesIdentidade.papel = argv[++i];
    } else if (argv[i] === '--nome') {
      if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) throw Error('informe o valor após --nome');
      opcoesIdentidade.nome = argv[++i];
    } else if (argv[i] === '--email') {
      if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) throw Error('informe o valor após --email');
      opcoesIdentidade.email = argv[++i];
    } else {
      args.push(argv[i]);
    }
  }
  return { args, raizArg, opcoes: principal ? { principal } : {}, opcoesIdentidade };
}

function eRepoGit(dir) {
  if (!dir || !existsSync(dir)) return false;
  try {
    execFileSync('git', ['rev-parse', '--git-dir'], { cwd: dir, stdio: 'ignore', windowsHide: true });
    return true;
  } catch {
    return false;
  }
}

function resolverRaiz(raizExterna, acao) {
  if (raizExterna !== undefined) return raizExterna;
  const cwd = process.cwd();
  if (eRepoGit(cwd)) return cwd;
  if (['desafio', 'aceitar', 'verificar'].includes(acao)) {
    const raizDoScript = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
    if (eRepoGit(raizDoScript)) return raizDoScript;
  }
  return cwd;
}

export function main(argv, raizExterna) {
  const { args: [acao, a, b, ...resto], raizArg, opcoes, opcoesIdentidade } = extrairOpcoes(argv);
  if (acao === 'identidade-agente' && !b && !resto.length && !(a && a.startsWith('--'))) {
    const base = raizExterna ?? process.cwd();
    if (a && raizArg && resolve(base, a) !== raizArg) {
      throw Error('informe <worktree> ou --raiz, não ambos distintos');
    }
    const alvo = a ? resolve(base, a) : raizArg;
    if (alvo) return configurarIdentidadeAgente(alvo, opcoesIdentidade);
  }
  const raiz = raizArg ?? resolverRaiz(raizExterna, acao);
  if (!opcoes.principal && ((acao==='rota' && a) || acao==='brief')) {
    const f=join(raiz,politica);
    const p=existsSync(f)?validar(JSON.parse(readFileSync(f,'utf8').replace(/^\uFEFF/,''))):{criticos:[]};
    if (acao==='brief') return brief(a,b,resto,p);
    return decidir(a,[b,...resto].filter(Boolean),p);
  }
  if (acao==='desafio' && a && b && !resto.length) return desafio(raiz,a,b,opcoes);
  if (acao==='aceitar' && a && b && resto.length===1) {
    if(!desafio(raiz,a,b,opcoes).resultados.length)throw Error('sem cenários protegidos nesta mudança');
    verificar(raiz,a,b,resto[0],opcoes);
    return {
      aceita:true,
      nota:'verificação local protege contra engano; a raiz de confiança oficial é o job risco da CI no PR (envie a note com: git push origin refs/notes/forge-vereditos)',
    };
  }
  if (acao==='verificar' && a && b && !resto.length) {
    verificar(raiz,a,b,null,opcoes);
    return {
      verificado:true,
      nota:'verificação local protege contra engano; a raiz de confiança oficial é o job risco da CI no PR',
    };
  }
  throw Error('risco.mjs rota <fluxo> [arquivos...] | brief <modo> <fluxo> <natureza> <arquivos...> | desafio <destino> <origem> [--principal <ref>] | aceitar <destino> <origem> <prova.json> [--principal <ref>] | verificar <destino> <origem> [--principal <ref>] [--raiz <dir>] | identidade-agente <worktree> [--papel <papel>] [--nome <nome>] [--email <email>] [--raiz <dir>]');
}
const ehPrincipal = (u, a = process.argv[1]) => { if (!a) return false; const m = fileURLToPath(u), t = resolve(a); if (m === t) return true; try { return realpathSync.native(m) === realpathSync.native(t); } catch { return false; } };
if (ehPrincipal(import.meta.url)) {
  try { console.log(JSON.stringify(main(process.argv.slice(2)),null,2)); }
  catch(e) { console.error(e.message);process.exitCode=1; }
}
