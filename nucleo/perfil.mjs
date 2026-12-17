#!/usr/bin/env node
// Perfil do responsável (pacote P02, ADR-0005). As preferências de quem manda (língua, perguntas, disco, portas, pastas, teto
// de prova…) vivem num ficheiro do utilizador, fora de qualquer repositório. O núcleo só conhece o padrão NEUTRO abaixo, que
// não tem caminhos nem preferências de ninguém.
//
// Ordem: 1) FORGE_RESPONSAVEL = caminho de um ficheiro (se a variável existe, o ficheiro tem de existir);
//        2) <pasta do utilizador>/.forge/responsavel.json; 3) o padrão neutro.
// Um ficheiro que existe mas é inválido é sempre um erro (nunca se cai no neutro em silêncio).
//
//   node forge/perfil.mjs     # 0 imprime a origem e o perfil efetivo; 1 perfil inválido
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { formatarErros, validar } from './esquema.mjs';
import { ErroConfig, lerJson } from './config.mjs';
import { ehPrincipal } from './principal.mjs';

export const ESQUEMA_RESPONSAVEL = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'esquemas', 'responsavel.schema.json'), 'utf8'));

// O padrão de quem não tem perfil: perguntas no chat, na língua do sistema, sem disco, pastas, conta nem custos autorizados.
export const NEUTRO = Object.freeze({
  versao: 1,
  nome: null,
  lingua: 'sistema',
  explicacoes: { skill: null, termos_tecnicos: 'livre' },
  perguntas: { modo: 'chat', excecoes_no_chat: [] },
  escrita: { skill: null, versao_skill: null, acrescentar_factos: false },
  disco: { instalacoes: null },
  portas_proibidas: [],
  pastas: { cache: null, vagas: null, validacao: null, transcricoes: null, ai_memory_binario: null, ai_memory_dados: null },
  gh: { conta: null },
  ci: { runner: null, tudo_na_ci: false },
  teto_de_prova: { usd_por_ticket: 0, usd_por_corrida_evals: 0 },
  kit_portao: null,
  pesados_max: null,
  agentes: { model_no_lancamento: true },
  skills_e_plugins: { responsavel: [], dominios_fora: [] },
  regras_ux: null,
});

export const ficheiroDoUtilizador = (home = homedir()) => join(home, '.forge', 'responsavel.json');

// Junta o perfil ao neutro: os objetos de 1.º nível juntam-se campo a campo; o resto substitui.
function juntar(base, perfil) {
  const saida = structuredClone(base);
  for (const [k, v] of Object.entries(perfil)) {
    const b = saida[k];
    saida[k] = b && typeof b === 'object' && !Array.isArray(b) && v && typeof v === 'object' && !Array.isArray(v) ? { ...b, ...v } : v;
  }
  return saida;
}

export function validarPerfil(perfil, nome = 'responsavel.json') {
  const erros = validar(ESQUEMA_RESPONSAVEL, perfil);
  if (erros.length) throw new ErroConfig(formatarErros(nome, erros));
  return perfil;
}

// → { perfil, origem: 'FORGE_RESPONSAVEL' | 'utilizador' | 'neutro', ficheiro }
export function lerPerfil({ env = process.env, home = homedir() } = {}) {
  let ficheiro = null;
  let origem = 'neutro';
  if (env.FORGE_RESPONSAVEL) {
    ficheiro = env.FORGE_RESPONSAVEL;
    origem = 'FORGE_RESPONSAVEL';
    if (!existsSync(ficheiro)) throw new ErroConfig(`FORGE_RESPONSAVEL aponta para um ficheiro que não existe (${ficheiro}). Correção: corrija o caminho ou tire a variável.`);
  } else if (existsSync(ficheiroDoUtilizador(home))) {
    ficheiro = ficheiroDoUtilizador(home);
    origem = 'utilizador';
  }
  if (!ficheiro) return { perfil: structuredClone(NEUTRO), origem, ficheiro };
  const perfil = validarPerfil(lerJson(ficheiro, 'perfil do responsável'), ficheiro);
  return { perfil: juntar(NEUTRO, perfil), origem, ficheiro };
}

export function main(_argv, { escrever = (t) => process.stdout.write(t), erro = (t) => process.stderr.write(t), ...opcoes } = {}) {
  try {
    const { perfil, origem, ficheiro } = lerPerfil(opcoes);
    escrever(`origem: ${origem}${ficheiro ? ` (${ficheiro})` : ''}\n${JSON.stringify(perfil, null, 2)}\n`);
    return 0;
  } catch (e) {
    if (!(e instanceof ErroConfig)) throw e;
    erro(e.message + '\n');
    return 1;
  }
}

if (ehPrincipal(import.meta.url)) process.exitCode = main(process.argv.slice(2));
