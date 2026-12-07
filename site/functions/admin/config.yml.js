// /admin/config.yml — конфиг Decap с адресом OAuth под текущий домен.
//
// Файл статический, но base_url должен совпадать с тем доменом, на котором
// открыта админка: иначе после авторизации браузер уходит на другой origin,
// и вход ломается. Поэтому отдаём тот же YAML, подставляя origin запроса —
// так работают сразу все домены проекта (pages.dev и основной).

export async function onRequestGet({ request, env }) {
  const origin = new URL(request.url).origin;
  const asset = await env.ASSETS.fetch(new URL('/admin/config.yml', request.url));
  const text = await asset.text();

  const patched = text.replace(/^(\s*)base_url:\s*.*$/m, `$1base_url: ${origin}/oauth`);

  return new Response(patched, {
    headers: {
      'Content-Type': 'text/yaml; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}
