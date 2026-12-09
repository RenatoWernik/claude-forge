// Gancho `isolar` do formato pytest do perfil de teste (P19a; a forma de hoje, que o web-python-ts recebe no P19). Entrada (stdin): { comando, id };
// saída (stdout): { comando } = a linha da PRÓPRIA unidade sem os alvos tests/…, -n, --junitxml e --durations, com o node id no fim; ou null.
import { readFileSync } from 'node:fs';

const { comando: c, id } = JSON.parse(readFileSync(0, 'utf8'));
let saida = null;
if (Array.isArray(c) && typeof id === 'string' && id.includes('::')) {
  const resto = c.filter((t, i) => !(/^tests[/]/.test(t) && !t.includes('::')) && !t.startsWith('--junitxml=') && !t.startsWith('--durations=') && t !== '-n' && c[i - 1] !== '-n');
  saida = { comando: [...resto, id] };
}
process.stdout.write(JSON.stringify(saida));
