'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { nomeValido } from '../lib/nome.mjs';

type Item = { id: number; nome: string };

export default function ListaDeItens() {
  const [itens, setItens] = useState<Item[] | null>(null);
  const [nome, setNome] = useState('');
  const [erro, setErro] = useState('');

  async function carregar() {
    setItens(null);
    const r = await fetch('/itens', { cache: 'no-store' });
    setItens(r.ok ? await r.json() : []);
  }

  useEffect(() => {
    void carregar();
  }, []);

  async function acrescentar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const motivo = nomeValido(nome);
    if (motivo) {
      setErro(motivo);
      return;
    }
    const r = await fetch('/itens', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ nome: nome.trim() }) });
    if (!r.ok) {
      setErro(r.status === 409 ? 'Esse item já existe.' : 'Não foi possível acrescentar.');
      return;
    }
    setErro('');
    setNome('');
    await carregar();
  }

  return (
    <section>
      <form onSubmit={acrescentar}>
        <label htmlFor="nome">Nome do item</label>
        <input id="nome" value={nome} onChange={(e) => setNome(e.target.value)} />
        <button type="submit">Acrescentar</button>
        {erro && <p role="alert">{erro}</p>}
      </form>
      {itens === null ? (
        <p role="status">A carregar…</p>
      ) : itens.length === 0 ? (
        <p>Sem itens.</p>
      ) : (
        <ul>
          {itens.map((i) => (
            <li key={i.id}>{i.nome}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
