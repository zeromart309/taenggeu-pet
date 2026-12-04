const headers = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'public, max-age=60',
  'X-Content-Type-Options': 'nosniff',
};

export async function onRequestGet({ request, env }) {
  const url = new URL('/releases/latest.json', request.url);
  const fallback = await env.ASSETS.fetch(new Request(url));
  if (fallback.ok) return new Response(fallback.body, { headers });
  return Response.json({ error: 'Release metadata unavailable' }, {
    status: 404,
    headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  });
}
