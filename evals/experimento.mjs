// Experimento pareado. Provas e gabaritos nunca entram no diretório das chamadas.
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, mkdirSync, mkdtempSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { renderizar } from '../bin/forge.mjs';
import { validarConfig } from '../nucleo/config.mjs';
import { lerPerfil } from '../nucleo/perfil.mjs';
import { decidir } from '../nucleo/motor/risco.mjs';

const ler=f=>readFileSync(f,'utf8');
const sha=s=>createHash('sha256').update(s).digest('hex');
const salvar=(f,obj)=>writeFileSync(f,JSON.stringify(obj,null,2)+'\n',{flag:'wx'});
const garantir=(b,msg)=>{if(!b)throw Error(msg);};
const modelo=process.env.FORGE_ESTUDO_MODELO;
const imagem=process.env.FORGE_ESTUDO_IMAGEM;
const cli=process.env.FORGE_ESTUDO_CLAUDE;
const runner=`const fs=require('fs');const d=JSON.parse(fs.readFileSync(0,'utf8'));
fs.mkdirSync('/tmp/provas');fs.writeFileSync('/tmp/solucao.mjs',d.c);
fs.writeFileSync('/tmp/provas/oculta.test.mjs',d.t);
const r=require('child_process').spawnSync(process.execPath,['--test','--test-reporter=tap','/tmp/provas/oculta.test.mjs'],{encoding:'utf8',timeout:8000});
const n=k=>Number(r.stdout?.match(new RegExp('^# '+k+' ([0-9]+)','m'))?.[1]);
const ok=r.status===0&&n('pass')>0&&n('fail')===0&&n('skipped')===0&&n('todo')===0;
process.stdout.write(JSON.stringify({ok,pass:n('pass'),fail:n('fail'),assert:r.stdout?.includes('ERR_ASSERTION')??false}));`;
export function executar(c,t) {
  garantir(/^sha256:[a-f0-9]{64}$/.test(imagem),'fixe a imagem local por resumo');
  const r=spawnSync('docker',['run','--rm','--pull=never','--network','none','--read-only','--cap-drop=ALL','--security-opt=no-new-privileges','--user','65534:65534','--memory=256m','--pids-limit=64','--cpus=1','--tmpfs','/tmp:rw,noexec,nosuid,size=16m,mode=1777','--workdir','/tmp','-i','--entrypoint','node',imagem,'-e',runner],{input:JSON.stringify({c,t}),timeout:90000,encoding:'utf8',windowsHide:true});
  garantir(r.status===0,'falha no isolamento: '+r.status+' '+(r.error?.message??'')+' '+String(r.stderr).slice(-200));
  return JSON.parse(r.stdout);
}
export function agenda(casos,n) {
  const linhas=[];
  for(let i=0;i<n;i++)for(const [k,c] of casos.entries()){
    for(const condicao of ((k+i)%2?['forge','base']:['base','forge']))linhas.push({id:c.id,rodada:i+1,condicao});
  }
  return linhas;
}
export function resumo(linhas,n) {
  return ['base','forge'].map(condicao=>{
    const amostra=linhas.filter(x=>x.condicao===condicao);
    const ids=[...new Set(amostra.map(x=>x.id))];
    const completas=ids.map(id=>amostra.filter(x=>x.id===id)).filter(xs=>xs.length===n);
    const acertos=amostra.filter(x=>x.ok).length;
    const usd=amostra.reduce((s,x)=>s+x.usd,0);
    return {condicao,tentativas:amostra.length,acertos,primeiras:amostra.filter(x=>x.rodada===1&&x.ok).length,
      completas:completas.length,consistentes:completas.filter(xs=>xs.every(x=>x.ok)).length,usd_estimados:usd,
      usd_por_acerto:acertos?usd/acertos:null,segundos:amostra.reduce((s,x)=>s+x.ms,0)/1000,
      tokens_entrada:amostra.reduce((s,x)=>s+x.entrada,0),tokens_saida:amostra.reduce((s,x)=>s+x.saida,0)};
  });
}
function modeloForge() {
  const config=validarConfig({versao:1,projeto:{nome:'estudo'},perfil_stack:'node-ts',modo:'direto'});
  const perfil=lerPerfil({env:{},home:mkdtempSync(join(tmpdir(),'forge-neutro-'))}).perfil;
  return renderizar(ler(new URL('../modelos/AGENTS.md',import.meta.url)),{config,perfil,lista:JSON.parse(ler(new URL('../modelos/marcadores.json',import.meta.url))).marcadores});
}
export function pedido({pedido,arquivos,grupo},instrucao) {
  const fluxo=decidir(grupo==='bug'?'rapido':grupo==='migracao'?'completo':'padrao',Object.keys(arquivos),{criticos:[]});
  return [instrucao?'Processo do projeto, aplicado somente ao recorte permitido:\n'+instrucao+'\nFluxo: '+JSON.stringify(fluxo):'',
    'Experimento isolado de implementação. Somente uma resposta, sem acesso a ferramentas, arquivos externos ou agentes. Ignore etapas externas do processo. Retorne somente o conteúdo completo do arquivo solucao.mjs, sem Markdown, sem explicações.',
    pedido, 'Arquivos iniciais: '+JSON.stringify(arquivos)].join('\n');
}
function chamar(input,cwd) {
  const args=['-p','--model',modelo,'--effort','medium','--output-format','json','--no-session-persistence','--restricted','--strict-mcp-config','--disable-slash-commands','--tools',''];
  const r=spawnSync(cli,args,{input,cwd,timeout:180000,encoding:'utf8',windowsHide:true,maxBuffer:8388608});
  if(r.status!==0) throw Error('Claude interrompido: '+String(r.stderr||r.stdout).replace(/https?:\\?\/\/\S+/g,'[url]').slice(0,200));
  const saida=JSON.parse(r.stdout);
  garantir(!saida.is_error && typeof saida.result==='string'&&Number.isFinite(saida.total_cost_usd),'Claude sem resultado ou cota esgotada');
  const c=saida.result.trim().replace(/^`{3}(?:javascript|js|mjs)?\s*\n([\s\S]*?)\n`{3}$/i,'$1');
  return {c,ms:saida.duration_ms,usd:saida.total_cost_usd,modelos:Object.keys(saida.modelUsage??{}),
    entrada:(saida.usage?.input_tokens??0)+(saida.usage?.cache_read_input_tokens??0)+(saida.usage?.cache_creation_input_tokens??0),saida:saida.usage?.output_tokens??0};
}

export function main([fase,ok]) {
  const pasta=process.env.FORGE_ESTUDO_DIR;
  garantir(pasta&&['controle','calibracao','principal'].includes(fase),'experimento.mjs controle | calibracao | principal');
  const manifesto=ler(join(pasta,'SHA256SUMS')),esperados=new Map();
  for(const l of manifesto.trim().split(/\r?\n/)){
    const m=/^([a-f0-9]{64})  ((?:casos|calibracao)\.json|provas\/[\w-]+\.test\.mjs)$/.exec(l);
    garantir(m&&sha(ler(join(pasta,m[2])))===m[1],'falha de integridade do corpus'); esperados.set(m[2],m[1]);
  }
  const calib=JSON.parse(ler(join(pasta,'calibracao.json'))),casos=JSON.parse(ler(join(pasta,'casos.json')));
  const todos=[...calib,...casos];
  garantir(calib.length===2&&casos.length===12&&new Set(todos.map(c=>c.id)).size===14&&esperados.size===16&&todos.every(c=>esperados.has('provas/'+c.id+'.test.mjs')),'amostra incompleta');
  const prova=id=>ler(join(pasta,'provas',id+'.test.mjs'));
  const d=join(pasta,'resultados'); mkdirSync(d,{recursive:true});
  const ficha={manifesto:sha(manifesto),imagem,runner:sha(runner)};
  if(fase==='controle'){
    for(const c of todos){
      const teste=prova(c.id),x=executar(c.aceita,teste),y=executar(c.recusa,teste);
      garantir(x.ok&&!y.ok&&y.assert&&y.pass>0,'controle inválido: '+c.id); console.log('controle',c.id,'ok');
    }
    writeFileSync(join(d,'controle.json'),JSON.stringify(ficha));console.log('14 referências e 14 defeitos confirmados no ambiente isolado');return;
  }
  garantir(ok==='--usar-cota'&&!process.env.CI&&!process.env.ANTHROPIC_API_KEY&&!process.env.ANTHROPIC_AUTH_TOKEN&&cli&&modelo&&process.env.CLAUDE_CONFIG_DIR,'execução manual requer cota autorizada e perfil isolado');
  garantir(ler(join(d,'controle.json'))===JSON.stringify(ficha),'repita o controle');
  const auth=JSON.parse(spawnSync(cli,['auth','status','--json'],{encoding:'utf8',windowsHide:true}).stdout);
  garantir(auth.loggedIn&&auth.authMethod==='claude.ai'&&auth.email&&auth.email===process.env.FORGE_ESTUDO_LOGIN,'conta incorreta');
  const instrucoes=modeloForge();
  const assinatura=sha(JSON.stringify({...ficha,modelo,instrucoes,pedido:pedido.toString(),chamar:chamar.toString()}));
  const principal=fase==='principal',amostra=principal?casos:calib,n=principal?3:1;
  if(principal){
    const pre=JSON.parse(ler(join(d,'calibracao.json')));
    garantir(pre.assinatura===assinatura&&pre.resumo.every(x=>x.tentativas===2&&x.acertos>0),'calibração insuficiente ou configuração alterada');
  }
  const linhas=[];
  for(const a of agenda(amostra,n)){
    const f=join(d,[a.id,a.rodada,a.condicao].join('-')+'.json');
    if(!existsSync(f)){
      const am=amostra.find(c=>c.id===a.id);
      const input=pedido(am,a.condicao==='forge'?instrucoes:'');
      const dir=mkdtempSync(join(tmpdir(),'amostra-'));
      const bruto=f+'.resposta';
      if(!existsSync(bruto))salvar(bruto,{assinatura,...chamar(input,dir)});
      const {c,...medidas}=JSON.parse(ler(bruto));
      garantir(medidas.assinatura===assinatura,'resposta de outra execução');
      salvar(f,{...a,...medidas,...executar(c,prova(a.id)),resposta:sha(c)});
    }
    const l=JSON.parse(ler(f));garantir(l.assinatura===assinatura,'versão diferente, não misturar amostras');linhas.push(l);
    console.log(linhas.length,a.id,a.condicao,l.ok,l.ms,l.usd);
  }
  const rel={assinatura,modelo,resumo:resumo(linhas,n),linhas};
  writeFileSync(join(d,fase+'.json'),JSON.stringify(rel,null,2));console.log(rel.resumo);
}
if(import.meta.url===pathToFileURL(resolve(process.argv[1]??'')).href){
  try{main(process.argv.slice(2));}catch(e){console.error(e.message);process.exitCode=1;}
}
