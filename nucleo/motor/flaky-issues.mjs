// A regra única do «flaky» (P06; porta do flaky-issues.mjs do projeto anterior em versão anterior, INFRA-01 C3/C4): passou só na repetição → uma issue `flaky`
// por teste, sem duplicar, com o log sem segredos. Serve os ganchos `flaky` e `repetidor` dos perfis.
// Chave = ficheiro + caminho completo dos títulos; o título da issue é `flaky: <ficheiro> › <título>` e a comparação é exata. Uma issue fechada com a
// mesma chave reabre-se e recebe o log (mantém o histórico); nunca se cria uma segunda. O `gh` só é chamado aqui (em modo lote).
import { spawnSync } from 'node:child_process';

// Segredos em formatos conhecidos: nunca vão para uma issue nem para a saída (conteúdo de testes é dado externo).
const SEGREDOS = [
  /FAKETOKEN_\w+/g, /gh[pousr]_[A-Za-z0-9]{20,}/g, /github_pat_\w+/g, /sk-ant-[\w-]+/g, /EAA[A-Za-z0-9]{20,}/g, /AIza[\w-]{30,}/g,
  /Bearer\s+[\w.~+/=-]+/gi, /(access_token|token|api[_-]?key|password|secret)=[^\s&"']+/gi,
];
export const limpar = (texto) => SEGREDOS.reduce((t, r) => t.replace(r, (m) => (/^(access_token|token|api|password|secret)/i.test(m) ? `${m.split('=')[0]}=[segredo]` : '[segredo]')), String(texto));

export const tituloDaIssue = (ficheiro, titulo) => `flaky: ${ficheiro} › ${titulo}`;
const gh = (args) => spawnSync('gh', args, { encoding: 'utf8', timeout: 60_000, windowsHide: true });
const saida = (r) => `${r.stderr ?? ''}${r.stdout ?? ''}`.trim().slice(0, 200);

/** `flakies`: [{ ficheiro, titulo, log }] (chaves únicas). Devolve a lista dos que NÃO ficaram registados (para o chamador avisar).
 *  `registo(f, { estado, numero })` diz o que ficou feito: 'conhecido' (já havia issue aberta), 'reaberto' (a issue estava fechada) ou 'novo' (criada). */
export function registarFlaky(flakies, { aviso = (m) => console.error(m), registo = () => {} } = {}) {
  if (!flakies.length) return [];
  const lista = gh(['issue', 'list', '--label', 'flaky', '--state', 'all', '--json', 'number,title,state', '--limit', '500']);
  if (lista.status !== 0) {
    for (const f of flakies) aviso(`flaky não registado (o gh falhou ao listar as issues: ${limpar(saida(lista))}): ${f.ficheiro} › ${f.titulo}`);
    return flakies;
  }
  let existentes = [];
  try { existentes = JSON.parse(lista.stdout || '[]'); } catch { /* lista ilegível: trata-se como a falha do gh */ }
  const naoRegistados = [];
  for (const f of flakies) {
    const titulo = tituloDaIssue(f.ficheiro, f.titulo);
    const corpo = limpar(f.log).slice(0, 20_000);
    const iguais = existentes.filter((e) => e.title === titulo);
    const issue = iguais.find((e) => e.state === 'OPEN') ?? iguais[0];
    let r, estado = 'novo', numero = null;
    if (issue) {
      numero = issue.number; estado = issue.state === 'OPEN' ? 'conhecido' : 'reaberto';
      if (estado === 'reaberto') gh(['issue', 'reopen', String(numero)]);
      r = gh(['issue', 'comment', String(numero), '--body', corpo]);
    } else { r = gh(['issue', 'create', '--title', titulo, '--label', 'flaky', '--body', corpo]); numero = /\/issues\/(\d+)/.exec(r.stdout ?? '')?.[1] ?? null; }
    if (r.status !== 0) { aviso(`flaky não registado (gh: ${limpar(saida(r))}): ${f.ficheiro} › ${f.titulo}`); naoRegistados.push(f); } else registo(f, { estado, numero });
  }
  return naoRegistados;
}
