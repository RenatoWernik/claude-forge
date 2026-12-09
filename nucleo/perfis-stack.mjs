// O carregador único dos perfis de stack de um projeto (P19c-2, ADR-0020). O `perfil_stack` do forge.config.json é texto (um perfil na raiz) ou uma
// lista [{ perfil, pasta, variante }]; cada perfil instala-se UMA vez em forge/perfis/<perfil>/, mesmo que sirva duas pastas. Os leitores do núcleo
// (cache-deps, ci-matriz, preflight, suite, check-ticket, entrada-fila, formatos) leem os perfis daqui, pela ordem da configuração; os ganchos de
// cada perfil correm por essa ordem. Ficam de fora, com o mesmo `entradasDe` copiado à mão porque correm sozinhos (só importam de node:), a cópia
// em uso do portão (portao/fasquias.mjs: nomesDosPerfis) e o limpar-testes; o forge doctor lê o perfil instalado cru (o oráculo: perfis-stack.test).
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ErroConfig, lerConfig, lerJson, validarPerfilStack } from './config.mjs';

// texto ou lista → [{ perfil, pasta, variante }] (pasta '.' e variante null por omissão)
export function entradasDe(perfilStack) {
  if (typeof perfilStack === 'string') return [{ perfil: perfilStack, pasta: '.', variante: null }];
  if (!Array.isArray(perfilStack)) return [];
  return perfilStack.map((e) => ({ perfil: e.perfil, pasta: e.pasta ?? '.', variante: e.variante ?? null }));
}

export const entradasDoProjeto = (raiz, config = lerConfig(raiz)) => entradasDe(config.perfil_stack);
export const nomesDe = (perfilStack) => [...new Set(entradasDe(perfilStack).map((e) => e.perfil))];

// Os perfis instalados, um por nome, pela ordem da configuração: [{ nome, pasta (a instalada), perfil, entradas: [{ pasta, variante }] }].
// Um perfil sem forge/perfis/<nome>/perfil.json fica de fora (só corre a base neutra do núcleo). validar: false = o JSON cru (quem valida à parte).
export function perfisDoProjeto(raiz, { config = lerConfig(raiz), validar = true } = {}) {
  const porNome = new Map();
  for (const e of entradasDe(config.perfil_stack)) {
    if (!porNome.has(e.perfil)) porNome.set(e.perfil, { nome: e.perfil, pasta: join(raiz, 'forge', 'perfis', e.perfil), entradas: [] });
    porNome.get(e.perfil).entradas.push({ pasta: e.pasta, variante: e.variante });
  }
  const r = [];
  for (const p of porNome.values()) {
    const f = join(p.pasta, 'perfil.json');
    if (!existsSync(f)) continue;
    const j = lerJson(f, `perfil ${p.nome}`);
    r.push({ ...p, perfil: validar ? validarPerfilStack(j) : j });
  }
  return r;
}

// Os ganchos `exportacao` dos módulos do campo `campo(perfil)` (um .mjs relativo à pasta do perfil), compostos pela ordem dos perfis. → null (nenhum
// perfil o declara), a função do único que o declara (tal e qual), ou uma que corre todas e junta { problemas, env } (o env de um passa aos seguintes).
export async function ganchoComposto(perfis, campo, exportacao) {
  const fs = [];
  for (const p of perfis) {
    const rel = campo(p.perfil);
    if (!rel) continue;
    const f = (await import(pathToFileURL(join(p.pasta, rel)).href))[exportacao];
    if (typeof f === 'function') fs.push(f);
  }
  if (fs.length <= 1) return fs[0] ?? null;
  return async (ctx) => {
    const problemas = [], env = {};
    for (const f of fs) {
      const r = await f({ ...ctx, env: { ...ctx.env, ...env } });
      problemas.push(...(r?.problemas ?? []));
      Object.assign(env, r?.env ?? {});
    }
    return { problemas, env };
  };
}

// O mesmo campo de lista de vários perfis, sem repetidos e pela ordem (partilhados, windows_sensivel, variáveis sintéticas, …).
export const uniao = (perfis, ler) => [...new Set(perfis.flatMap((p) => ler(p.perfil) ?? []))];

// O único perfil que declara `campo` (entrada_fila: a seleção da entrada é uma por projeto); dois → ErroConfig com a correção; nenhum → null.
export function unicoCom(perfis, campo) {
  const com = perfis.filter((p) => p.perfil[campo] !== undefined);
  if (com.length > 1) throw new ErroConfig(`os perfis ${com.map((p) => p.nome).join(' e ')} declaram ambos ${campo}: o projeto só tem um. Correção: deixe-o num só perfil (forge/perfis/<perfil>/perfil.json)`);
  return com[0] ?? null;
}
