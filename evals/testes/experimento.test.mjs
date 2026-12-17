import test from 'node:test';
import assert from 'node:assert/strict';
import { agenda, pedido, resumo } from '../experimento.mjs';

test('protocolo: cada condição aparece primeiro 18 vezes, amostras parciais não ganham consistência',()=>{
  const casos=Array.from({length:12},(_,i)=>({id:'c'+i}));
  const linhas=agenda(casos,3).map((a,i)=>({...a,ok:i!==0,usd:1,ms:100,entrada:1,saida:2}));
  assert.equal(linhas.length,72);
  assert.equal(linhas.filter((x,i)=>i%2===0&&x.condicao==='base').length,18);
  assert.equal(new Set(linhas.map(a=>[a.id,a.rodada,a.condicao].join('/'))).size,72);
  assert.deepEqual(resumo(linhas,3).map(x=>[x.primeiras,x.consistentes,x.usd_estimados]),[[11,11,36],[12,12,36]]);
  assert.ok(resumo(linhas.slice(0,24),3).every(x=>x.completas===0));
});
test('protocolo: referência, defeito e identificação nunca são parte do pedido',()=>{
  const caso={pedido:'tarefa',arquivos:{'arquivo':'texto'},grupo:'bug',id:'oculto',aceita:'oculta',recusa:'oculta'};
  for(const metodo of ['','metodo']){
    const texto=pedido(caso,metodo);
    assert.ok(!texto.includes('ocult'));
    assert.ok(texto.includes('tarefa')&&texto.includes('texto'));
    assert.equal(texto.includes('metodo'),!!metodo);
  }
});
