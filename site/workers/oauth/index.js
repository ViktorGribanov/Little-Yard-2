// OAuth-прокси для Decap CMS: обменивает код GitHub на токен и возвращает его
// админке через postMessage. Секреты живут в переменных Worker'а.
//
//   GITHUB_CLIENT_ID      — из GitHub OAuth App
//   GITHUB_CLIENT_SECRET  — оттуда же (secret)
//
// Маршруты:
//   /auth      → редирект на GitHub
//   /callback  → обмен кода на токен, ответ для окна-родителя
//   /          → проверка живости

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/auth') {
      const params = new URLSearchParams({
        client_id: env.GITHUB_CLIENT_ID || '',
        scope: 'repo',
        redirect_uri: `${url.origin}/callback`,
      });
      return Response.redirect(`https://github.com/login/oauth/authorize?${params}`, 302);
    }

    if (url.pathname === '/callback') {
      const code = url.searchParams.get('code');
      if (!code) return new Response('no code', { status: 400 });

      const tokenResponse = await fetch('https://github.com/login/oauth/access_token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          client_id: env.GITHUB_CLIENT_ID,
          client_secret: env.GITHUB_CLIENT_SECRET,
          code,
        }),
      });

      const data = await tokenResponse.json().catch(() => ({}));
      const payload = JSON.stringify({
        token: data.access_token || '',
        provider: 'github',
      });
      const message = JSON.stringify(`authorization:github:success:${payload}`);

      const html = `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><title>Авторизация</title></head>
<body>
<p>Авторизация завершена, окно можно закрыть.</p>
<script>
  (function () {
    var message = ${message};
    function receive(event) {
      window.opener.postMessage(message, event.origin || '*');
      window.removeEventListener('message', receive, false);
    }
    window.addEventListener('message', receive, false);
    if (window.opener) {
      window.opener.postMessage('authorizing:github', '*');
    }
  })();
</script>
</body></html>`;

      return new Response(html, {
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
      });
    }

    return new Response('Little Yard OAuth proxy is running', { status: 200 });
  },
};
