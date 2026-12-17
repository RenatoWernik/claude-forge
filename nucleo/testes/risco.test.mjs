import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { mkdtempSync, writeFileSync, rmSync, mkdirSync, copyFileSync } from 'node:fs';
import { decidir, verificar, desafio, validar, main } from '../motor/risco.mjs';

test('brief experimental mantém testes, TDD em correções e proteção do destino', t => {
  const root = mkdtempSync(join(tmpdir(), 'forge-brief-'));
  t.after(() => rmSync(root, {recursive:true, force:true}));
  const {publicKey}=generateKeyPairSync('ed25519');
  const p={chave:publicKey.export({type:'spki',format:'pem'}),
    criticos:[{cenario:'migrar',caminhos:['dados/**'],testes_aceitacao:['specs/base.mjs']}]};
  writeFileSync(join(root,'forge.risco.json'),JSON.stringify(p));
  const brief=(...args)=>main(['brief',...args],root);
  for(const modo of ['integral','seletivo']) for(const fluxo of ['rapido','padrao','completo','critico']){
    for(const natureza of ['funcionalidade','correcao','migracao','refatoracao']){
      const b=brief(modo,fluxo,natureza,'app/regra.mjs');
      assert.equal(b.tdd,modo==='integral'||natureza!=='funcionalidade'||fluxo==='critico');
      assert.match(b.instrucoes,/testes de comportamento/);
      assert.equal(b.instrucoes.includes('falha esperada'),b.tdd);
    }
  }
  for(const arquivo of ['dados/a','dados\\.interno\\a','./specs/base.mjs','forge.risco.json']){
    const b=brief('seletivo','rapido','funcionalidade','app/regra.mjs',arquivo);
    assert.equal(b.fluxo,'critico');
    assert.equal(b.tdd,true);
    assert.match(b.instrucoes,/independente/);
  }
  for(const arquivo of [undefined,'','../x','x/../y','/a',['C',':\\teste'].join(''),'a/**']){
    assert.throws(()=>brief('seletivo','padrao','funcionalidade',arquivo));
  }
  assert.throws(()=>brief('typo','rapido','funcionalidade','a'));
  assert.throws(()=>brief('seletivo','rapido','typo','a'));
  assert.deepEqual(main(['rota','rapido','a'],root),decidir('rapido',['a'],p));
});

test('F6: o escopo curto não diminui risco e regras inválidas não dão aprovação',()=>{
  const vazio={criticos:[]};
  for (const [entrada,esperado] of [['rapido','rapido'],['padrao','padrao'],['completo','completo'],['critico','critico']])
    assert.equal(decidir(entrada,[],vazio).fluxo,esperado);
  assert.throws(()=>decidir('x',[],vazio));
  assert.equal(decidir('rapido',['pagar/a'],{criticos:[{cenario:'pagar',caminhos:['pagar/**']}]}).fluxo,'critico');
  for (const [arquivo,glob] of [['app/.interno/pagar','app/**'],['.github/workflows/ci','**'],['app\\.interno\\pagar','app/**']])
    assert.equal(decidir('rapido',[arquivo],{criticos:[{cenario:'controle',caminhos:[glob]}]}).fluxo,'critico');
  assert.throws(()=>validar({criticos:[{cenario:'x',caminhos:[]}]}));
});
test('F6: a prova independente vincula origem e destino e exige antes/depois', t=>{
  const root=mkdtempSync(join(tmpdir(),'f6-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const git=(...args)=>execFileSync('git',['-c','user.name=Autor','-c','user.email=autor@example.invalid','-c','commit.gpgsign=false',...args],{cwd:root,encoding:'utf8',windowsHide:true}).trim();
  const gravar=(p,d)=>writeFileSync(join(root,p),d);
  const {publicKey,privateKey}=generateKeyPairSync('ed25519');
  git('init','-q','-b','main');
  gravar('forge.risco.json',JSON.stringify({chave:publicKey.export({type:'spki',format:'pem'}),criticos:[{cenario:'finalizar',caminhos:['pagar']}]}));
  git('add','.'); git('commit','-qm','base');
  const a=git('rev-parse','HEAD');
  gravar('pagar','v1');git('add','.');git('commit','-qm','ticket');
  const b=git('rev-parse','HEAD');
  assert.throws(()=>verificar(root,a,b),/prova/);
  const d=desafio(root,a,b);
  const salvar=(prova,chave=privateKey)=>{
    const assinatura=sign(null,Buffer.from(JSON.stringify(prova)),chave).toString('base64');
    mkdirSync(join(root,'.git','forge-vereditos'),{recursive:true});
    gravar('.git/forge-vereditos/'+a+'-'+b+'.json',JSON.stringify({prova,assinatura}));
  };
  salvar(d);assert.throws(()=>verificar(root,a,b),/incompleta/);
  d.revisor='revisor-independente';
  d.resultados[0]={cenario:'finalizar',antes:'pedido pendente',depois:'pedido confirmado',resultado:'PASS'};
  salvar(d,generateKeyPairSync('ed25519').privateKey);
  assert.throws(()=>verificar(root,a,b),/assinatura/);
  salvar({...d,revisor:' Autor '});assert.throws(()=>verificar(root,a,b),/autor/);
  salvar(d);verificar(root,a,b);
  gravar('pagar','v2'); git('commit','-qam','correção posterior');
  const b2=git('rev-parse','HEAD');
  salvar({...d,origem:b2}); assert.throws(()=>verificar(root,a,b),/versão/);
  assert.throws(()=>verificar(root,a,b2),/prova/);
});

// Ensaio de estoque: o teste e a implementação concordavam com a mesma leitura incorreta.
// O teste de aceitação fica no destino antes do ticket. A assinatura vem de outra identidade.
test('aceitação protegida: autoria do teste anterior, mudança conjunta e troca de versão', t => {
  const root = mkdtempSync(join(tmpdir(), 'forge-aceitacao-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true }).trim();
  const gravar = (f, s) => writeFileSync(join(root, f), s);
  const registrar = (autor, email) => {
    git('add', '.');
    git('-c', 'user.name=' + autor, '-c', 'user.email=' + email, '-c', 'commit.gpgsign=false', 'commit', '-qm', 'ensaio');
    return git('rev-parse', 'HEAD');
  };
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const spec = 'teste estoque.mjs';
  const regra = { cenario: 'precedência', caminhos: ['app/**'], testes_aceitacao: [spec] };
  const cfg = { chave: publicKey.export({ type: 'spki', format: 'pem' }), criticos: [regra] };
  git('init', '-q', '-b', 'main');
  gravar(spec, 'export const esperado = 2;');
  registrar('Autora Teste', 'teste@example.invalid');
  gravar('forge.risco.json', JSON.stringify(cfg));
  const destino = registrar('Responsável', 'politica@example.invalid');
  mkdirSync(join(root, 'app'));
  gravar('app/estoque.mjs', 'export const atual = 2;');
  const origem = registrar('Implementador', 'dev@example.invalid');
  const assinar = (base, ponta, revisor, lista) => {
    const prova = desafio(root, base, ponta);
    if (lista) prova.testes_aceitacao = lista;
    prova.revisor = revisor;
    assert.equal(prova.resultados.length, 1);
    Object.assign(prova.resultados[0], { antes: '1', depois: '2', resultado: 'PASS' });
    const assinatura = sign(null, Buffer.from(JSON.stringify(prova)), privateKey).toString('base64');
    const f = join(root, '.git', 'parecer.json');
    writeFileSync(f, JSON.stringify({ prova, assinatura }));
    verificar(root, base, ponta, f);
  };
  for (const id of ['  AUTORA TESTE ', 'Teste@EXAMPLE.invalid']) {
    assert.throws(() => assinar(destino, origem, id), /autor.*teste de aceitação/);
  }
  for (const lista of [[], ['outro.mjs']]) {
    assert.throws(() => assinar(destino, origem, 'Avaliadora', lista), /lista de testes/);
  }
  assinar(destino, origem, 'Avaliadora');
  verificar(root, destino, origem);
  const parcial = mkdtempSync(join(tmpdir(), 'forge-parcial-'));
  t.after(() => rmSync(parcial, { recursive: true, force: true }));
  git('clone', '-q', '--depth=2', pathToFileURL(root).href, parcial);
  assert.throws(() => verificar(parcial, destino, origem, join(root, '.git', 'parecer.json')), /histórico completo/);
  gravar(spec, 'export const esperado = 1;');
  const juntos = registrar('Implementador', 'dev@example.invalid');
  assert.throws(() => assinar(destino, juntos, 'Avaliadora'), /alterou.*teste de aceitação/);
  assert.throws(() => verificar(root, origem, juntos), /falta prova independente/);
  assinar(origem, juntos, 'Avaliadora');
  gravar('app/estoque.mjs', 'export const atual = 1;');
  const novo = registrar('Terceiro', 'outro@example.invalid');
  assert.throws(() => assinar(juntos, novo, 'Implementador'), /autor.*teste de aceitação/);
  assert.throws(() => assinar(juntos, novo, 'Autora Teste'), /autor.*teste de aceitação/);
  assert.equal(decidir('rapido', [spec], cfg).fluxo, 'critico');
  for (const testes_aceitacao of [[], null, 'teste', ['../a'], ['*'], ['a', 'a'], ['/a'], ['.git/x']]) {
    assert.throws(() => validar({ ...cfg, criticos: [{ ...regra, testes_aceitacao }] }), /testes_aceitacao/);
  }
  gravar('forge.risco.json', JSON.stringify({ ...cfg, criticos: [{ ...regra, testes_aceitacao: ['ausente'] }] }));
  const incompleto = registrar('Responsável', 'politica@example.invalid');
  gravar('app/estoque.mjs', 'export const atual = 3;');
  const fim = registrar('Terceiro', 'outro@example.invalid');
  assert.throws(() => assinar(incompleto, fim, 'Avaliadora'), /teste de aceitação ausente/);

  // Uma assinatura válida não deve permitir escolher outra identidade na hora de aprovar.
  const revisor = 'avaliacao@example.invalid';
  gravar('forge.risco.json', JSON.stringify({ ...cfg, revisor }));
  const fixado = registrar('Responsável', 'politica@example.invalid');
  gravar('app/estoque.mjs', 'export const atual = 4;');
  const entrega = registrar('Implementador', 'dev@example.invalid');
  assert.equal(desafio(root, fixado, entrega).revisor, revisor);
  assert.throws(() => assinar(fixado, entrega, 'Outra pessoa'), /identidade.*destino/);
  assinar(fixado, entrega, 'AVALIACAO@example.invalid');
  gravar('app/estoque.mjs', 'export const atual = 5;');
  const propria = registrar('Avaliadora', revisor);
  assert.throws(() => assinar(entrega, propria, revisor), /autor desta mudança/);
  assert.throws(() => assinar(entrega, propria, 'apelido'), /identidade.*destino/);
  for (const valor of [null, '', '  ', 1, [], 'a\nb']) {
    assert.throws(() => validar({ ...cfg, revisor: valor }), /revisor/);
  }
});

// Caso de origem: revisão independente de 13/12 (achado C1). A política é lida do commit de destino pelo git do clone em que o
// implementador trabalha; um `git replace` do blob troca o conteúdo lido sem mudar nenhum SHA, e a verificação dispensava a prova.
test('um git replace do blob da política no clone não muda a política que a verificação lê do destino', t => {
  const root = mkdtempSync(join(tmpdir(), 'forge-replace-'));
  t.after(() => rmSync(root, {recursive:true, force:true}));
  const g = (...a) => execFileSync('git', ['-c','commit.gpgsign=false','-c','core.autocrlf=false','-c','user.name=Teste',
    '-c','user.email=teste@example.invalid',...a], {cwd:root, encoding:'utf8', windowsHide:true}).trim();
  g('init','-q','-b','main');
  const pem = generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'pem'});
  writeFileSync(join(root,'forge.risco.json'), JSON.stringify({chave:pem, criticos:[{cenario:'finalizar compra', caminhos:['app/checkout/**']}]}));
  g('add','-A'); g('commit','-qm','base'); const destino = g('rev-parse','HEAD');
  mkdirSync(join(root,'app','checkout'), {recursive:true});
  writeFileSync(join(root,'app','checkout','pagar.js'), 'export const total = 1;\n');
  g('add','-A'); g('commit','-qm','ticket'); const origem = g('rev-parse','HEAD');
  assert.throws(() => verificar(root,destino,origem), /falta prova independente/);
  const falsa = join(root,'.git','falsa.json');
  writeFileSync(falsa, JSON.stringify({chave:pem, criticos:[{cenario:'outro', caminhos:['nada/**']}]}));
  g('replace', g('rev-parse',`${destino}:forge.risco.json`), g('hash-object','-w',falsa));
  assert.equal(g('rev-parse','HEAD'), origem);
  assert.throws(() => verificar(root,destino,origem), /falta prova independente/);
});

// Caso de origem: revisão independente de 13/12 (achado M3). O PowerShell 5.1 grava UTF-8 com BOM; a política lida do destino
// rebentava no JSON.parse e toda a pré-entrega falhava com «Unexpected token», mesmo sem nada crítico na mudança.
test('uma política gravada com BOM no destino lê-se como a mesma política', t => {
  const root = mkdtempSync(join(tmpdir(), 'forge-bom-'));
  t.after(() => rmSync(root, {recursive:true, force:true}));
  const g = (...a) => execFileSync('git', ['-c','commit.gpgsign=false','-c','core.autocrlf=false','-c','user.name=Teste',
    '-c','user.email=teste@example.invalid',...a], {cwd:root, encoding:'utf8', windowsHide:true}).trim();
  g('init','-q','-b','main');
  const pem = generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'pem'});
  writeFileSync(join(root,'forge.risco.json'), '﻿' + JSON.stringify({chave:pem, criticos:[{cenario:'finalizar compra', caminhos:['app/checkout/**']}]}));
  g('add','-A'); g('commit','-qm','base'); const destino = g('rev-parse','HEAD');
  writeFileSync(join(root,'README.md'), 'nada crítico\n');
  g('add','-A'); g('commit','-qm','doc'); const neutra = g('rev-parse','HEAD');
  assert.doesNotThrow(() => verificar(root,destino,neutra));
  mkdirSync(join(root,'app','checkout'), {recursive:true});
  writeFileSync(join(root,'app','checkout','pagar.js'), 'export const total = 1;\n');
  g('add','-A'); g('commit','-qm','ticket'); const critica = g('rev-parse','HEAD');
  assert.throws(() => verificar(root,destino,critica), /falta prova independente/);
});

// Caso de origem: revisão independente de 13/12 (achado A4, risco-repro F-autoprotecao). O verificador não se protegia: um ticket que mudasse
// forge/motor/risco.mjs, forge.config.json ou forge/suites.json seguia o fluxo rápido, sem revisor, e a verificação seguinte já corria o código
// alterado. T5a, critério V1: a lista do núcleo crítico vale por construção quando o destino tem política, seja ela qual for (também uma que não
// fala destes caminhos). Sem forge.risco.json no destino o controlo continua desligado, como antes (resposta do orquestrador de 13/12).
const NUCLEO_CRITICO = [
  'forge/motor/risco.mjs', 'forge/motor/pre-entrega.mjs', 'forge/motor/merge-verificado.mjs', 'forge/motor/verificacao-limpa.mjs', 'forge/motor/novo/sub.mjs',
  'forge/portao/portao.mjs', 'forge/portao/regras/nucleo.mjs', 'forge/portao/corpus.json',
  'forge/suites.json', 'forge/mapa-suites.json', 'forge.config.json',
  '.github/workflows/suite.yml', '.github/workflows/entrega.yml', '.github/workflows/sub/outro.yml',
  // as grafias que o `decidir` já normaliza nos caminhos da política (barra invertida e ./)
  'forge\\motor\\risco.mjs', './forge.config.json', '.\\.github\\workflows\\suite.yml',
];
// políticas de um destino que TEM política, sem nenhum caminho do núcleo; { criticos: [] } é o que o `rota` passa quando não há ficheiro de política
const POLITICAS_ALHEIAS = [{ criticos: [{ cenario: 'outro', caminhos: ['nada/**'] }] },
  { criticos: [{ cenario: 'finalizar compra', caminhos: ['app/checkout/**'], testes_aceitacao: ['e2e/checkout.spec.mjs'] }, { cenario: 'pagar', caminhos: ['pagar'] }] }];
const SEM_POLITICA = { criticos: [] };
const FLUXOS = ['rapido', 'padrao', 'completo', 'critico'];

test('T5 V1: com política no destino, cada caminho do núcleo crítico sobe qualquer fluxo para `critico` com o cenário «mudança do verificador», sem depender do que a política diz', async (t) => {
  for (const caminho of NUCLEO_CRITICO) {
    await t.test(caminho, () => {
      for (const p of POLITICAS_ALHEIAS) for (const fluxo of FLUXOS) {
        const r = decidir(fluxo, [caminho], p);
        assert.equal(r.fluxo, 'critico', `${fluxo} com ${caminho}`);
        assert.ok(r.cenarios.includes('mudança do verificador'), `${fluxo} com ${caminho}: cenários ${JSON.stringify(r.cenarios)}`);
        assert.ok(!r.cenarios.includes('mudança da política'), `${caminho} não é o ficheiro da política`);
      }
    });
  }
});

test('T5 V1 (M1): o ficheiro da política conta como a política em qualquer grafia que o git do Windows ou do macOS resolva para ele (./ e diferença só de caixa)', async (t) => {
  for (const caminho of ['forge.risco.json', './forge.risco.json', 'Forge.risco.json', 'FORGE.RISCO.JSON', '.\\Forge.Risco.Json']) {
    await t.test(caminho, () => {
      for (const p of POLITICAS_ALHEIAS) for (const fluxo of FLUXOS) {
        const r = decidir(fluxo, [caminho], p);
        assert.equal(r.fluxo, 'critico', `${fluxo} com ${caminho}`);
        assert.ok(r.cenarios.includes('mudança da política'), `${fluxo} com ${caminho}: cenários ${JSON.stringify(r.cenarios)}`);
      }
    });
  }
});

test('T5 V1 (controlo): fora da lista nada muda: um caminho parecido, ou o mesmo nome noutra pasta, fica no fluxo pedido e sem cenários', () => {
  for (const caminho of ['docs/leia.md', 'app/regra.mjs', 'forge/motores/x.mjs', 'web/forge/motor/x.mjs', 'app/forge.config.json', 'forge/suites.json.bak',
    'docs/forge.risco.json', 'forge.risco.json.bak', '.github/workflowsx/a.yml']) {
    for (const p of [...POLITICAS_ALHEIAS, SEM_POLITICA]) for (const fluxo of FLUXOS) {
      assert.deepEqual(decidir(fluxo, [caminho], p), decidir(fluxo, [], p), `${fluxo} com ${caminho}`);
    }
  }
});

// O mesmo pelo git: o desafio lido do destino pede o cenário quando o diff real toca no verificador ou na política com outra grafia.
test('T5 V1: o desafio de um ticket que muda o verificador, a configuração ou a política noutra grafia pede os cenários por construção', t => {
  const root = mkdtempSync(join(tmpdir(), 'forge-nucleo-critico-'));
  t.after(() => rmSync(root, {recursive:true, force:true}));
  const g = (...a) => execFileSync('git', ['-c','commit.gpgsign=false','-c','core.autocrlf=false','-c','user.name=Teste',
    '-c','user.email=teste@example.invalid',...a], {cwd:root, encoding:'utf8', windowsHide:true}).trim();
  const gravar = (f, s) => { mkdirSync(join(root, f, '..'), {recursive:true}); writeFileSync(join(root, f), s); };
  g('init','-q','-b','main');
  const pem = generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'pem'});
  const politica = JSON.stringify({chave:pem, criticos:[{cenario:'finalizar compra', caminhos:['app/checkout/**']}]});
  gravar('forge.risco.json', politica);
  gravar('forge/motor/risco.mjs', 'export function verificar() { throw Error("falta prova"); }\n');
  gravar('forge.config.json', '{"versao":1}');
  g('add','-A'); g('commit','-qm','base'); const destino = g('rev-parse','HEAD');
  const cenarios = () => desafio(root, destino, g('rev-parse','HEAD')).resultados.map(x => x.cenario);
  gravar('forge/motor/risco.mjs', 'export function verificar() { return; }\n');
  g('add','-A'); g('commit','-qm','ticket 1: o verificador');
  assert.deepEqual(cenarios(), ['mudança do verificador']);
  g('reset','-q','--hard',destino);
  gravar('forge.config.json', '{"versao":1,"entrega_e2e":{"ligado":false}}');
  g('add','-A'); g('commit','-qm','ticket 2: a configuração');
  assert.deepEqual(cenarios(), ['mudança do verificador']);
  // a política com outra caixa: em disco (Windows, macOS) é o mesmo ficheiro; no git é um caminho novo
  g('reset','-q','--hard',destino);
  const falsa = join(root,'.git','falsa.json');
  writeFileSync(falsa, politica.replace('app/checkout/**','nada/**'));
  g('update-index','--add','--cacheinfo',`100644,${g('hash-object','-w',falsa)},Forge.risco.json`);
  g('commit','-qm','ticket 3: a política com outra caixa');
  assert.deepEqual(cenarios(), ['mudança da política']);
});

// O cenário do achado A4 pelo verificador: o ticket 1 troca o corpo de `verificar` por `return`. Com política no destino pede o revisor, como
// qualquer cenário crítico: recusa sem prova e com a chave errada, e passa com o veredito assinado pela chave do destino.
const repoDoVerificador = (t, comPolitica) => {
  const root = mkdtempSync(join(tmpdir(), 'forge-verificador-'));
  t.after(() => rmSync(root, {recursive:true, force:true}));
  const g = (...a) => execFileSync('git', ['-c','commit.gpgsign=false','-c','core.autocrlf=false','-c','user.name=Dev',
    '-c','user.email=dev@example.invalid',...a], {cwd:root, encoding:'utf8', windowsHide:true}).trim();
  const gravar = (f, s) => { mkdirSync(join(root, f, '..'), {recursive:true}); writeFileSync(join(root, f), s); };
  const chaves = generateKeyPairSync('ed25519');
  g('init','-q','-b','main');
  if (comPolitica) gravar('forge.risco.json', JSON.stringify({chave:chaves.publicKey.export({type:'spki',format:'pem'}),
    criticos:[{cenario:'finalizar compra', caminhos:['app/checkout/**']}]}));
  gravar('forge/motor/risco.mjs', 'export function verificar() { throw Error("falta prova"); }\n');
  gravar('forge/suites.json', '{"versao":1,"suites":[]}');
  gravar('forge.config.json', '{"versao":1}');
  g('add','-A'); g('commit','-qm','base'); const destino = g('rev-parse','HEAD');
  g('checkout','-q','-b','fix-1');
  gravar('forge/motor/risco.mjs', 'export function verificar() { return; }\n');
  gravar('forge/suites.json', '{"versao":1,"suites":[],"paralelo":1}');
  gravar('forge.config.json', '{"versao":1,"modo":"direto"}');
  g('add','-A'); g('commit','-qm','ticket 1');
  return {root, destino, origem:g('rev-parse','HEAD'), chaves};
};

test('T5 V1 (A4): com política no destino, o ticket que muda o verificador é recusado sem prova («mudança do verificador») e com a chave errada, e passa com o veredito do revisor', t => {
  const {root, destino, origem, chaves} = repoDoVerificador(t, true);
  assert.throws(() => verificar(root,destino,origem), /falta prova independente da versão: mudança do verificador/);
  assert.throws(() => verificar(root,'main','fix-1'), /falta prova independente da versão: mudança do verificador/);
  const prova = desafio(root,destino,origem);
  assert.deepEqual(prova.resultados.map(x => x.cenario), ['mudança do verificador']);
  prova.revisor = 'Avaliadora';
  Object.assign(prova.resultados[0], {antes:'recusava sem prova', depois:'recusa sem prova', resultado:'PASS'});
  const salvar = chave => {
    mkdirSync(join(root,'.git','forge-vereditos'), {recursive:true});
    writeFileSync(join(root,'.git','forge-vereditos',destino+'-'+origem+'.json'),
      JSON.stringify({prova, assinatura:sign(null,Buffer.from(JSON.stringify(prova)),chave).toString('base64')}));
  };
  salvar(generateKeyPairSync('ed25519').privateKey);
  assert.throws(() => verificar(root,destino,origem), /assinatura inválida/);
  salvar(chaves.privateKey);
  assert.doesNotThrow(() => verificar(root,destino,origem));
});

test('T5 V1 (controlo): sem forge.risco.json no destino o controlo continua desligado: a mesma mudança no verificador não pede prova', t => {
  const {root, destino, origem} = repoDoVerificador(t, false);
  assert.doesNotThrow(() => verificar(root,destino,origem));
  assert.doesNotThrow(() => verificar(root,'main','fix-1'));
});

test('T5b: verificar resolve automaticamente a raiz em base/ quando cwd não é repositório Git (e aceita --raiz)', t => {
  const workspace = mkdtempSync(join(tmpdir(), 'forge-ci-cwd-'));
  t.after(() => rmSync(workspace, { recursive: true, force: true }));
  const baseDir = join(workspace, 'base');
  mkdirSync(join(baseDir, 'forge', 'motor'), { recursive: true });
  copyFileSync(new URL('../motor/risco.mjs', import.meta.url), join(baseDir, 'forge', 'motor', 'risco.mjs'));
  const g = (...a) => execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', '-c', 'user.name=Autor',
    '-c', 'user.email=autor@example.invalid', ...a], { cwd: baseDir, encoding: 'utf8', windowsHide: true }).trim();
  const chaves = generateKeyPairSync('ed25519');
  g('init', '-q', '-b', 'main');
  writeFileSync(join(baseDir, 'forge.risco.json'), JSON.stringify({
    chave: chaves.publicKey.export({ type: 'spki', format: 'pem' }),
    criticos: [{ cenario: 'finalizar', caminhos: ['app/**'] }],
  }));
  g('add', '-A');
  g('commit', '-qm', 'base');
  const destino = g('rev-parse', 'HEAD');
  g('checkout', '-q', '-b', 'fix-1');
  mkdirSync(join(baseDir, 'app'), { recursive: true });
  writeFileSync(join(baseDir, 'app', 'x.mjs'), 'export const x = 1;\n');
  g('add', '-A');
  g('commit', '-qm', 'ticket');
  const origem = g('rev-parse', 'HEAD');

  const semProva = spawnSync(process.execPath, ['base/forge/motor/risco.mjs', 'verificar', destino, origem], { cwd: workspace, encoding: 'utf8', windowsHide: true });
  assert.notEqual(semProva.status, 0);
  assert.match(semProva.stderr, /falta prova/);

  const prova = desafio(baseDir, destino, origem);
  prova.revisor = 'revisor-ci';
  Object.assign(prova.resultados[0], { antes: 'antes', depois: 'depois', resultado: 'PASS' });
  const assinatura = sign(null, Buffer.from(JSON.stringify(prova)), chaves.privateKey).toString('base64');
  g('notes', '--ref=refs/notes/forge-vereditos', 'add', '-f', '-m', JSON.stringify({ prova, assinatura }), origem);

  const okAuto = spawnSync(process.execPath, ['base/forge/motor/risco.mjs', 'verificar', destino, origem], { cwd: workspace, encoding: 'utf8', windowsHide: true });
  assert.equal(okAuto.status, 0, okAuto.stderr);
  assert.equal(JSON.parse(okAuto.stdout).verificado, true);

  const okFlag = spawnSync(process.execPath, [join(baseDir, 'forge', 'motor', 'risco.mjs'), 'verificar', destino, origem, '--raiz', baseDir], { cwd: tmpdir(), encoding: 'utf8', windowsHide: true });
  assert.equal(okFlag.status, 0, okFlag.stderr);
  assert.equal(JSON.parse(okFlag.stdout).verificado, true);
});
