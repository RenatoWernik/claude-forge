// Gancho `isolar` do formato playwright do perfil de teste (P19a; a forma de hoje, que o web-python-ts recebe no P19). Entrada (stdin): { comando, id };
// saída (stdout): { comando } = a linha da unidade sem --shard nem --project, com o ficheiro (sempre com `/`: o Playwright lê-o como regex), --grep e o
// projeto do id `[projeto] › ficheiro › título`; ou null.
import { readFileSync } from 'node:fs';

const escapaRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const { comando: c, id } = JSON.parse(readFileSync(0, 'utf8'));
const pw = typeof c === 'string' && typeof id === 'string' && /^\[(.+?)\] › (.+?) › (.+)$/.exec(id);
const saida = pw ? { comando: `${c.replace(/\s--(?:shard|project)=\S+/g, '')} "${pw[2].replace(/\\/g, '/')}" --grep "${escapaRegex(pw[3].split(' › ').pop()).replace(/"/g, '\\"')}" --project=${pw[1]}` } : null;
process.stdout.write(JSON.stringify(saida));
