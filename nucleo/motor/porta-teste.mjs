#!/usr/bin/env node
// A porta do banco de testes de uma worktree fica gravada em .forge/ambiente-teste.json. Depois de um reinício o Windows (Hyper-V/WinNAT)
// reserva intervalos novos de portas e a porta gravada pode cair num deles: o compose não sobe o banco de testes e a suíte sai com 4.
// Caso de origem (projeto anterior): 49932 (02/12) e 50262 (03/12, intervalo 50165–50264) — ambas depois de um reinício da máquina.
// P14a: porte do porta-teste.mjs do projeto anterior (versão anterior) + a volta que o suite-completa.ps1 fazia (`garantePorta`) e as `portas_proibidas` do perfil do responsável.
// Uso: node forge/motor/porta-teste.mjs <porta> → sai 0 se a porta (e a +1, que o compose interpola) se pode usar, 1 se não.
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import net from 'node:net';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lerPerfil } from '../perfil.mjs';
import { ehPrincipal } from '../principal.mjs';

// intervalos [inicio, fim] da saída do `netsh int ipv4 show excludedportrange protocol=tcp` (qualquer língua: só as linhas com 2 números)
export function intervalosReservados(texto) {
  return String(texto).split(/\r?\n/).map((l) => l.trim().match(/^(\d+)\s+(\d+)/)).filter(Boolean).map((m) => [Number(m[1]), Number(m[2])]);
}

export function reservada(porta, intervalos) {
  return intervalos.some(([a, b]) => porta >= a && porta <= b);
}

function lerReservas() {
  if (process.platform !== 'win32') return [];
  try { return intervalosReservados(execFileSync('netsh', ['int', 'ipv4', 'show', 'excludedportrange', 'protocol=tcp'], { encoding: 'utf8', windowsHide: true })); }
  catch { return []; }
}

// as portas que o perfil do responsável proíbe (ex.: as dos servidores de memória que já existem na máquina); um perfil ilegível não proíbe nada aqui
export function portasProibidas({ env = process.env } = {}) {
  try { return lerPerfil({ env, home: (process.platform === 'win32' ? env.USERPROFILE : env.HOME) || homedir() }).perfil.portas_proibidas ?? []; } catch { return []; }
}

function abre(porta) {
  return new Promise((ok) => { const s = net.createServer(); s.once('error', () => ok(false)); s.listen(porta, '127.0.0.1', () => s.close(() => ok(true))); });
}

export async function usavel(porta, { reservas = lerReservas(), tentaAbrir = abre, proibidas = portasProibidas() } = {}) {
  if (!Number.isInteger(porta) || porta < 1024 || porta > 65534) return false;
  if (reservada(porta, reservas) || reservada(porta + 1, reservas)) return false;
  if (proibidas.includes(porta) || proibidas.includes(porta + 1)) return false;
  return (await tentaAbrir(porta)) && (await tentaAbrir(porta + 1));
}

// uma porta efémera que o sistema dá agora (a do .ps1: TcpListener na porta 0)
export function portaEfemera() {
  return new Promise((ok, falha) => { const s = net.createServer(); s.once('error', falha); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
}

// A volta do suite-completa.ps1: a porta gravada, se ainda se pode usar; senão até `tentativas` portas efémeras novas, e a escolhida grava-se.
// Só se chama com o serviço PARADO (com ele de pé, a porta dele lia-se «ocupada» e trocava-se). Devolve a porta, ou null (nenhuma serve: ambiente, saída 4).
export async function garantePorta(gravada, { gravar = () => {}, usavel: pode = usavel, efemera = portaEfemera, tentativas = 20, aviso = () => {} } = {}) {
  if (gravada !== undefined && gravada !== null && (await pode(Number(gravada)))) return Number(gravada);
  for (let i = 0; i < tentativas; i++) {
    const nova = await efemera();
    if (await pode(nova)) {
      if (gravada !== undefined && gravada !== null) aviso(`a porta ${gravada} já não se pode usar (reservada pelo Windows, proibida pelo perfil do responsável ou ocupada); passa a ${nova}`);
      gravar(nova);
      return nova;
    }
  }
  return null;
}

if (ehPrincipal(import.meta.url)) {
  process.exit((await usavel(Number(process.argv[2]))) ? 0 : 1);
}
