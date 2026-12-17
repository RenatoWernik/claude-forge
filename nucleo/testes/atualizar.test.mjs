import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, writeFileSync, readFileSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { atualizar, prontidao } from '../../bin/atualizar.mjs';

const h = (s) => createHash('sha256').update(s).digest('hex');
function ambiente(t) {
  const d = mkdtempSync(join(tmpdir(), 'migra-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  const file = (n) => join(d,'forge',n);
  mkdirSync(file('')); mkdirSync(join(d,'novo'));
  const manifest = (f) => ({versao: '2.1.0+' + h(JSON.stringify(f)).slice(0,12), ficheiros:f});
  const old = manifest({'a':h('1'),'b':h('b')});
  writeFileSync(file('a'),'1'); writeFileSync(file('b'),'b'); writeFileSync(file('custom'),'mine');
  writeFileSync(file('VERSAO'),old.versao); writeFileSync(file('MANIFESTO.json'),JSON.stringify(old));
  writeFileSync(join(d,'novo','a'),'2');writeFileSync(join(d,'novo','c'),'3');
  const op = { pasta:d, fonte:join(d,'novo'), alvo:manifest({'a':h('2'),'c':h('3')}) };
  return {op,file};
}
test('F5: plano não escreve, cópia anterior preservada, segunda execução vazia', t=>{
  const {op,file}=ambiente(t);
  const plano=atualizar(op);
  assert.equal(plano.mudancas.length,3); assert.equal(readFileSync(file('a'),'utf8'),'1');
  const {backup}=atualizar({...op, aplicar:true});
  assert.equal(readFileSync(join(backup,'b'),'utf8'),'b');
  assert.equal(readFileSync(file('custom'),'utf8'),'mine');
  assert.equal(readFileSync(file('a'),'utf8'),'2'); assert.equal(existsSync(file('b')),false);
  assert.deepEqual(atualizar({...op,aplicar:true}).mudancas,[]);
});
test('F5: desvio local, colisão e manifesto adulterado interrompem antes de substituir', t=>{
  const {op,file}=ambiente(t);
  for(const n of ['a','c']) {
    writeFileSync(file(n),'x');
    assert.throws(()=>atualizar({...op,aplicar:true}),/conflito/i);
    assert.equal(readFileSync(file(n),'utf8'),'x');
    if(n==='a')writeFileSync(file('a'),'1');
  }
  writeFileSync(file('MANIFESTO.json'),JSON.stringify({versao:'x',ficheiros:{'../x':h('x')}}));
  assert.throws(()=>atualizar({...op,aplicar:true}),/manifesto/i);
});
test('F5: fonte divergente não muda a instalação anterior',t=>{
  const {op,file}=ambiente(t);
  writeFileSync(join(op.fonte,'c'),'inválida');
  assert.throws(()=>atualizar({...op,aplicar:true}),/fonte/);
  assert.equal(readFileSync(file('a'),'utf8'),'1');
});
test('F5: distinguir instalação, testes e implementação',()=>{
  assert.deepEqual(prontidao([{ok:true,item:'perfil de stack x',aviso:'x: o formato «opcional» está por verificar'}],'testar'), []);
  const sinais=[{ok:true,item:'manifesto das suítes',aviso:'comando null'},{ok:true,item:'skills e plugins (nucleo): x (versão não verificada)'}];
  assert.equal(prontidao(sinais,'testar').length,1);
  assert.equal(prontidao(sinais.slice(1),'testar').length,0);
  assert.equal(prontidao(sinais.slice(1),'implementar').length,1);
});

test('F7: colisões estruturais bloqueiam antes da escrita inclusive caixa, prefixo e diretório vazio',t=>{
  for (const n of ['C','diretorio','prefixo']) {
    const {op,file}=ambiente(t);
    if(n==='C')writeFileSync(file('C'),'custom');
    else if(n==='diretorio')mkdirSync(file('c'));
    else {
      writeFileSync(file('pasta'),'custom');
      mkdirSync(join(op.fonte,'pasta'));
      writeFileSync(join(op.fonte,'pasta','c'),'3');
      op.alvo.ficheiros['pasta/c']=h('3');
      op.alvo.versao='2.1.0+'+h(JSON.stringify(op.alvo.ficheiros)).slice(0,12);
    }
    const {conflitos} = atualizar(op);
    assert.ok(conflitos.length>0);
    assert.deepEqual(conflitos,[...new Set(conflitos)]);
    assert.throws(()=>atualizar({...op,aplicar:true}),/conflito local/);
    assert.equal(existsSync(join(op.pasta,'.forge')),false);
  }
});

// Caso de origem: revisão independente de 13/12 (achado M13). Num clone Windows com core.autocrlf=true o git reescreve com CRLF
// os ficheiros do núcleo que o .gitattributes do projeto não fixa em LF (um .cjs, um LICENSE). O resumo deixava de bater com o
// manifesto e o `forge update` parava com «conflito local», sem haver edição nenhuma.
test('M13: um ficheiro do núcleo que só difere no fim de linha não é conflito local, e uma edição real continua a ser', t => {
  const monta = (conteudoLocal) => {
    const d = mkdtempSync(join(tmpdir(), 'migra-crlf-'));
    t.after(() => rmSync(d, { recursive: true, force: true }));
    const file = (n) => join(d,'forge',n);
    mkdirSync(file('')); mkdirSync(join(d,'novo'));
    const manifest = (f) => ({versao: '2.1.0+' + h(JSON.stringify(f)).slice(0,12), ficheiros:f});
    const lf = 'linha 1\nlinha 2\n';
    const old = manifest({'LICENSE':h(lf),'a':h('1')});
    writeFileSync(file('LICENSE'),conteudoLocal); writeFileSync(file('a'),'1');
    writeFileSync(file('VERSAO'),old.versao); writeFileSync(file('MANIFESTO.json'),JSON.stringify(old));
    writeFileSync(join(d,'novo','LICENSE'),lf); writeFileSync(join(d,'novo','a'),'2');
    return { op:{ pasta:d, fonte:join(d,'novo'), alvo:manifest({'LICENSE':h(lf),'a':h('2')}) }, file, lf };
  };
  const { op, file, lf } = monta('linha 1\r\nlinha 2\r\n');
  const plano = atualizar(op);
  assert.deepEqual(plano.conflitos, []);
  assert.deepEqual(plano.mudancas.map(m => m.arquivo).sort(), ['LICENSE','a']); // o LICENSE volta aos bytes do manifesto
  atualizar({ ...op, aplicar:true });
  assert.equal(readFileSync(file('a'),'utf8'), '2');
  assert.equal(readFileSync(file('LICENSE'),'utf8'), lf);
  assert.deepEqual(atualizar(op).mudancas, []); // 2.ª prévia vazia
  const editado = monta('linha 1\r\nlinha ALTERADA\r\n');
  assert.deepEqual(atualizar(editado.op).conflitos, ['LICENSE']);
  assert.throws(() => atualizar({ ...editado.op, aplicar:true }), /conflito local/);
});
