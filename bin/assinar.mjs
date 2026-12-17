// Executado somente pelo revisor no ambiente separado com a chave privada.
import { readFileSync, writeFileSync } from 'node:fs';
import { createPrivateKey, sign } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { ehPrincipal } from '../nucleo/principal.mjs';
export function assinar([origem,chave,destino,...resto]) {
  if (!origem || !chave || !destino || resto.length) throw Error('assinar.mjs observacoes.json chave.pem veredito.json');
  const prova=JSON.parse(readFileSync(origem,'utf8').replace(/^\uFEFF/,''));
  if (!prova.revisor?.trim()|| !Array.isArray(prova.resultados)||!prova.resultados.length||
    !prova.resultados.every(r=>r?.cenario?.trim()&&r.antes?.trim()&&r.depois?.trim()&&r.resultado==='PASS'))throw Error('revisão incompleta ou reprovada');
  const key=createPrivateKey(readFileSync(chave));
  if(key.asymmetricKeyType!=='ed25519') throw Error('chave incompatível');
  const assinatura=sign(null,Buffer.from(JSON.stringify(prova)),key).toString('base64');
  writeFileSync(destino,JSON.stringify({prova,assinatura})+'\n',{flag:'wx'});
}
if (ehPrincipal(import.meta.url)) {
  try { assinar(process.argv.slice(2)); } catch(e) {console.error(e.message);process.exitCode=1;}
}
