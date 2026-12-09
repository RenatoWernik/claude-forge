#!/usr/bin/env node
// Acrescenta uma linha ao checkpoint do orquestrador com a hora do relógio local (#450: quatro horas escritas à mão saíram erradas em 29–30/11).
//   node forge/continuidade/checkpoint.mjs "<texto>" [--arquivo <ficheiro>]
// Escreve `- AAAA-MM-DD HH:MM <texto>` no fim do ficheiro, só em append (as linhas antigas não se tocam). Não há opção para impor a hora; um texto que
// já começa por uma hora é recusado. Sem --arquivo, usa .checkpoints/<orquestrador.nome>.md (forge.config.json) da cópia principal do repositório
// (as worktrees não o têm). O portão do projeto (regra do checkpoint à mão, P07) barra a escrita direta nesse ficheiro e aponta para aqui.
// Saída: 0 escrito; 1 recusado.
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lerConfig } from '../config.mjs';

const p2 = (n) => String(n).padStart(2, '0');
export const carimbo = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
const COMECA_POR_HORA = /^\s*(?:[-*]\s*)?(?:\d{4}-\d{2}-\d{2}\s+)?\d{1,2}:\d{2}\b/;

export function acrescentar(arquivo, texto, agora = new Date()) {
  const t = String(texto).replace(/\r\n/g, '\n').trim();
  if (!t) throw new Error('texto vazio');
  if (COMECA_POR_HORA.test(t)) throw new Error('o texto já começa por uma hora: a hora vem do relógio, não a escreva');
  if (!existsSync(arquivo)) throw new Error(`${arquivo} não existe (passe --arquivo; o script não cria checkpoints)`);
  const bytes = readFileSync(arquivo);
  const semFim = bytes.length > 0 && bytes[bytes.length - 1] !== 10;
  appendFileSync(arquivo, `${semFim ? '\n' : ''}- ${carimbo(agora)} ${t}\n`);
}

// O checkpoint do orquestrador: .checkpoints/<orquestrador.nome>.md na cópia principal (a pasta-mãe do git-common-dir), lido a partir
// de qualquer worktree. O nome vem do forge.config.json dessa cópia.
export function arquivoPadrao(de = dirname(fileURLToPath(import.meta.url))) {
  const r = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: de, encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error('não achei o repositório: passe --arquivo');
  const principal = dirname(r.stdout.trim());
  let nome;
  try {
    nome = lerConfig(principal).orquestrador.nome;
  } catch (e) {
    throw new Error(`não consegui ler o nome do orquestrador (${e.message.split('\n')[0]}): passe --arquivo ou corra forge init`);
  }
  return join(principal, '.checkpoints', `${nome}.md`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    const args = process.argv.slice(2), palavras = [];
    let arquivo = null;
    for (let i = 0; i < args.length; i++) {
      if (args[i] === '--arquivo') { arquivo = args[++i]; if (!arquivo) throw new Error('--arquivo pede um caminho'); }
      else if (args[i].startsWith('--')) throw new Error(`opção desconhecida: ${args[i]} (a hora vem sempre do relógio)`);
      else palavras.push(args[i]);
    }
    acrescentar(arquivo ?? arquivoPadrao(), palavras.join(' '));
  } catch (e) { process.stderr.write(`checkpoint: ${e.message}\n`); process.exitCode = 1; }
}
