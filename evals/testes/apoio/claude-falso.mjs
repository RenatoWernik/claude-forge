// Claude Code falso para os testes dos evals (P25). Nunca chama a rede nem um modelo. Cada chamada acrescenta uma linha JSON
// ({ args, stdin }) a FALSO_LOG, que é o oráculo das chamadas (0 linhas = nenhuma chamada).
// - plugin validate <p>: sai FALSO_VALIDATE (0 por omissão).
// - plugin marketplace add <p>: guarda <p> em $CLAUDE_CONFIG_DIR/falso-marketplace.txt.
// - plugin install forge@forge ...: copia o marketplace (sem .git nem node_modules) para $CLAUDE_CONFIG_DIR/plugins/cache/forge/forge/0.
// - plugin list --json: a lista dos instalados; FALSO_INSTALL_FORA=<pasta> devolve essa pasta como installPath; FALSO_SEM_FORGE=1, a lista vazia.
// - -p (o modo com modelo): lê o pedido do stdin e escreve { result: FALSO_RESULTADO, total_cost_usd: FALSO_CUSTO }.
import { appendFileSync, cpSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const stdin = args.includes('-p') ? readFileSync(0, 'utf8') : '';
if (process.env.FALSO_LOG) appendFileSync(process.env.FALSO_LOG, `${JSON.stringify({ args, stdin })}\n`);
const conf = process.env.CLAUDE_CONFIG_DIR ?? '';
const [a, b, c] = args;

if (args.includes('-p')) {
  process.stdout.write(JSON.stringify({ type: 'result', result: process.env.FALSO_RESULTADO ?? '{}', total_cost_usd: Number(process.env.FALSO_CUSTO ?? 0.01) }));
} else if (a === 'plugin' && b === 'validate') {
  process.exit(Number(process.env.FALSO_VALIDATE ?? 0));
} else if (a === 'plugin' && b === 'marketplace' && c === 'add') {
  writeFileSync(join(conf, 'falso-marketplace.txt'), args[3]);
} else if (a === 'plugin' && b === 'install') {
  const origem = readFileSync(join(conf, 'falso-marketplace.txt'), 'utf8');
  const destino = join(conf, 'plugins', 'cache', 'forge', 'forge', '0');
  cpSync(origem, destino, { recursive: true, filter: (f) => !/[\\/](\.git|node_modules)$/.test(f) });
  writeFileSync(join(conf, 'falso-instalados.json'), JSON.stringify([{ id: 'forge@forge', scope: 'user', installPath: destino }]));
} else if (a === 'plugin' && b === 'list') {
  const f = join(conf, 'falso-instalados.json');
  let lista = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : [];
  if (process.env.FALSO_SEM_FORGE) lista = [];
  if (process.env.FALSO_INSTALL_FORA) lista = lista.map((x) => ({ ...x, installPath: process.env.FALSO_INSTALL_FORA }));
  process.stdout.write(JSON.stringify(lista));
} else {
  process.stderr.write(`claude falso: comando desconhecido ${args.join(' ')}\n`);
  process.exit(9);
}
