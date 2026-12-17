// projeto anterior #710 (D-0181): quando é que o merge verificado corre o complemento Windows no PC (a parte das suítes que o CI salta; mv-ci.mjs, complementosLocais,
// P13). Só se a união dos diffs tocar em código sensível ao Windows: a lista versionada do projeto (manifesto.windows_sensivel do forge.config.json),
// mais a rede de segurança dos próprios ficheiros só-Windows (um teste novo que a lista esqueça corre-se na mesma). O resto corre só no CI.
// O glob (`casa`) serve também os ficheiros partilhados da re-corrida seletiva (#478).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ER = new Map();
// `**/` = zero ou mais pastas, `**` = qualquer coisa, `*` = qualquer coisa menos `/`
export function casa(glob, ficheiro) {
  if (!ER.has(glob)) ER.set(glob, new RegExp(`^${glob.replace(/[.+^${}()|[\]\\?]/g, '\\$&').replace(/\*\*\/|\*\*|\*/g, (m) => (m === '**/' ? '(?:.*/)?' : m === '**' ? '.*' : '[^/]*'))}$`));
  return ER.get(glob).test(ficheiro);
}

export const lerLista = (raiz, caminho) => { const f = join(raiz, caminho); return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null; };

// a lista do projeto mais os `windows_sensivel` do perfil de stack (P19a, ADR-0020: os globs de uma stack); sem a lista do projeto fica null (corre sempre)
export const comSensiveisDoPerfil = (lista, perfil) => (lista ? { ...lista, globs: [...(lista.globs ?? []), ...(perfil?.windows_sensivel ?? [])] } : null);

export function tocaWindows(ficheiros, lista) {
  const por = [];
  for (const ficheiro of ficheiros) { const g = lista.globs.find((x) => casa(x.glob, ficheiro)); if (g) por.push({ ficheiro, glob: g.glob }); }
  return { sim: por.length > 0, por };
}

// os ficheiros de teste que os complementos correm (caminhos a partir da raiz do repositório); `relativos` diz de que pasta vêm os de um comando
// que corre noutra pasta (ex.: { 'tests/': 'api/' } para os `tests/…` de um bloco que corre em api/); cada complemento pode trazer os seus
// (`c.relativos`, do complementosLocais do mv-ci.mjs, P13), que mandam sobre os da chamada
export function ficheirosDoComplemento(complementos, relativos = {}) {
  const f = new Set();
  for (const c of complementos) {
    const rel = { ...relativos, ...c.relativos };
    for (const t of c.comando) {
      if (t.startsWith('-') || !/\.\w+$/.test(t) || c.lancador === t) continue; // um ficheiro (com extensão), nunca uma opção nem o lançador
      const pre = Object.keys(rel).find((p) => t.startsWith(p));
      f.add(pre ? `${rel[pre]}${t}` : t);
    }
  }
  return f;
}

// → { corre, motivo }. `lista` null (ficheiro em falta) = corre sempre: nunca saltar por falta de dados
export function decideWindows(ficheiros, lista, complementos, caminho, relativos) {
  if (!lista) return { corre: true, motivo: `sem a lista ${caminho} (não existe nesta junção): corre sempre` };
  const soWindows = ficheirosDoComplemento(complementos, relativos);
  const por = tocaWindows(ficheiros, lista).por.map((p) => `${p.ficheiro} (regra ${p.glob})`);
  for (const f of ficheiros) if (soWindows.has(f) && !por.some((p) => p.startsWith(`${f} `))) por.push(`${f} (ficheiro que só corre no PC; falta na lista)`);
  if (por.length) return { corre: true, motivo: `a união toca em código sensível ao Windows: ${por.slice(0, 5).join('; ')}${por.length > 5 ? `; +${por.length - 5}` : ''}` };
  return { corre: false, motivo: `${ficheiros.length} ficheiro(s) na união e nenhum toca em código sensível ao Windows (lista ${caminho}): corre só no CI` };
}
