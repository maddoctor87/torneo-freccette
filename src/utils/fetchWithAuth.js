export async function fetchWithAuth(url, options = {}) {
  let token = localStorage.getItem('token');
  options.headers = options.headers || {};
  if (token) {
    options.headers['Authorization'] = `Bearer ${token}`;
  }
  const base = (import.meta.env.BASE_URL || '/').replace(/\/$/, '');
  const redirectHome = () => {
    localStorage.removeItem('token');
    window.location.href = `${base}/`;
  };
  let response = await fetch(url, options); // <-- usa fetch, NON fetchWithAuth

  // Se token scaduto, prova a refreshare
  if (response.status === 401 && !options._retry) {
    const refreshRes = await fetch(`${import.meta.env.VITE_API_URL}/api/refresh-token`, {
      method: 'POST',
      credentials: 'include'
    });
    if (refreshRes.ok) {
      const contentType = refreshRes.headers.get('content-type');
      if (!contentType || !contentType.includes('application/json')) {
        redirectHome();
        return;
      }
      const data = await refreshRes.json();
      localStorage.setItem('token', data.token);
      options.headers['Authorization'] = `Bearer ${data.token}`;
      options._retry = true;
      response = await fetch(url, options); // <-- usa fetch, NON fetchWithAuth
    } else {
      redirectHome();
      return;
    }
  }
  if (response.status === 403) {
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      try {
        const data = await response.clone().json();
        if (data?.error === 'Token non valido.' || data?.error === 'Token mancante.') {
          redirectHome();
        }
      } catch {
        // ignore
      }
    }
  }
  return response;
}
