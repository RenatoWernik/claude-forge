// Atualização transacional do núcleo. O projeto mantém a sua configuração, perfis e arquivos fora do manifesto.
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readdirSync, mkdirSync, mkdtempSync, writeFileSync, cpSync, renameSync, unlinkSync } from 'node:fs';
import { join, dirname } from 'node:path';

const hash = (buf) => createHash('sha256').update(buf).digest('hex');
const digest = f => hash(readFileSync(f));
// O mesmo conteúdo com CRLF trocado por LF: o que o git escreve num clone Windows com core.autocrlf=true (achado M13).
const digestLF = f => hash(Buffer.from(readFileSync(f,'latin1').replaceAll('\r\n','\n'),'latin1'));
function validar(m) {
  const files = m?.ficheiros;
  if (!files || typeof files !== 'object' || Array.isArray(files) || !Object.keys(files).length ||
      !/^\d+\.\d+\.\d+\+[a-f0-9]{12}$/.test(m.versao) ||
      m.versao.split('+')[1] !== hash(JSON.stringify(files)).slice(0,12)) throw Error('manifesto inválido ou modificado');
  const visto = new Set();
  for (const [f,h] of Object.entries(files)) {
    const nome = f.toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(h) || visto.has(nome) || ['versao','manifesto.json'].includes(nome) ||
        f.split('/').some(s => !s || s === '.' || /[. ]$|[\\:\0]/.test(s))) throw Error('caminho ou resumo inválido no manifesto: '+f);
    visto.add(nome);
  }
}
function inventario(raiz) {
  const files = new Map();
  function listar(p) {
    const f = join(raiz,p), tipo = lstatSync(f);
    if (tipo.isSymbolicLink()) throw Error('link não suportado na atualização: '+f);
    if (tipo.isDirectory()) {
      if(p) files.set(p,null);
      for (const e of readdirSync(f).sort()) listar(p ? p+'/'+e : e);
    }
    else if (tipo.isFile()) files.set(p,digest(f));
    else throw Error('ficheiro especial: '+p);
  }
  listar('');
  return files;
}
export function atualizar({pasta,fonte,alvo,aplicar=false}) {
  const dir = join(pasta,'forge'), inicio = inventario(dir);
  const local = JSON.parse(readFileSync(join(dir,'MANIFESTO.json'),'utf8'));
  validar(local); validar(alvo);
  if (readFileSync(join(dir,'VERSAO'),'utf8').trim() !== local.versao) throw Error('versão local diferente do manifesto');
  const mudancas = [], conflitos = new Set();
  // O plano compara também pastas vazias, prefixos e grafias diferentes no Windows.
  const nomes = new Map();
  function registrar(f, pasta) {
    const chave=f.normalize('NFC').toLowerCase();
    const anterior=nomes.get(chave);
    if(anterior && (anterior.f!==f || anterior.pasta!==pasta)) conflitos.add(f);
    nomes.set(chave,{f,pasta});
  }
  for(const [f,h] of inicio) registrar(f,h===null);
  for(const f of Object.keys(alvo.ficheiros)) {
    const partes=f.split('/');
    for(let i=1;i<partes.length;i++) registrar(partes.slice(0,i).join('/'),true);
    registrar(f,false);
  }
  for (const f of new Set([...Object.keys(local.ficheiros),...Object.keys(alvo.ficheiros)])) {
    let atual = inicio.get(f), soFimDeLinha = false;
    const antes = Object.hasOwn(local.ficheiros,f) ? local.ficheiros[f] : undefined, depois = Object.hasOwn(alvo.ficheiros,f) ? alvo.ficheiros[f] : undefined;
    if (depois && digest(join(fonte,f)) !== depois) throw Error('fonte divergente: '+f);
    // Diferença só de fim de linha não é edição local: conta como o ficheiro do manifesto, e volta aos bytes dele quando fica na versão nova.
    if (typeof atual === 'string' && atual !== antes && atual !== depois) {
      const lf = digestLF(join(dir,f));
      if (antes && (lf === antes || lf === depois)) { atual = lf; soFimDeLinha = true; } // só para ficheiros que o manifesto local já tinha
    }
    if (atual !== antes && atual !== depois) conflitos.add(f);
    else if (atual !== depois || (soFimDeLinha && depois)) mudancas.push({arquivo:f,acao:!antes?'adicionar':!depois?'remover':'atualizar'});
  }
  const plano = {de:local.versao,para:alvo.versao,mudancas,conflitos:[...conflitos]};
  if (!aplicar) return plano;
  if (conflitos.size) throw Error('conflito local, nenhuma alteração: '+plano.conflitos.join(', '));
  if (!mudancas.length && plano.de === plano.para) return plano;
  // Fora do núcleo instalado e dentro da pasta de estado local já ignorada pelo Git.
  const estado=join(pasta,'.forge');
  if (existsSync(estado) && lstatSync(estado).isSymbolicLink()) throw Error('estado local não pode ser link');
  mkdirSync(estado,{recursive:true});
  const tmp=mkdtempSync(join(estado,'atualizacao-')), novo=join(tmp,'novo'), backup=join(tmp,'anterior');
  cpSync(dir,novo,{recursive:true,errorOnExist:true,force:false});
  for (const {arquivo:f,acao} of mudancas) {
    const destino=join(novo,f);
    if (acao==='remover') unlinkSync(destino);
    else {
      mkdirSync(dirname(destino),{recursive:true});
      cpSync(join(fonte,f),destino,{force:acao!=='adicionar',errorOnExist:true});
    }
  }
  writeFileSync(join(novo,'MANIFESTO.json'),JSON.stringify(alvo,null,2)+'\n');
  writeFileSync(join(novo,'VERSAO'),alvo.versao+'\n');
  const copiado=inventario(novo);
  for (const [f,h] of Object.entries(alvo.ficheiros)) if(copiado.get(f)!==h) throw Error('cópia inválida: '+f);
  for (const [f,h] of inicio) if (!Object.hasOwn(local.ficheiros,f) && !['VERSAO','MANIFESTO.json'].includes(f) && copiado.get(f)!==h) throw Error('personalização alterada: '+f);
  if (JSON.stringify([...inventario(dir)])!==JSON.stringify([...inicio])) throw Error('o projeto mudou durante a atualização');
  renameSync(dir,backup);
  try { renameSync(novo,dir); }
  catch(e) { renameSync(backup,dir); throw e; }
  return {...plano,backup};
}

export function prontidao(itens, tarefa) {
  return itens.filter(({ok,item,aviso}) => !ok ||
    (aviso && /^(manifesto das suítes|perfil de stack)/.test(item) && !/sem entrega|: o formato «.+» está por verificar/.test(aviso)) ||
    (tarefa==='implementar' && item.startsWith('skills e plugins (nucleo)') && (aviso || item.includes('não verificada'))));
}
