// O ecrã fala com a API por aqui: o API_URL lê-se em cada pedido (o build não o conhece).
async function paraApi(init?: RequestInit) {
  const base = process.env.API_URL;
  if (!base) return new Response(JSON.stringify({ erro: 'API_URL em falta' }), { status: 503, headers: { 'content-type': 'application/json' } });
  const r = await fetch(`${base}/api/itens`, { cache: 'no-store', ...init });
  return new Response(await r.text(), { status: r.status, headers: { 'content-type': 'application/json' } });
}

export async function GET() {
  return paraApi();
}

export async function POST(pedido: Request) {
  return paraApi({ method: 'POST', headers: { 'content-type': 'application/json' }, body: await pedido.text() });
}
