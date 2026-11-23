async function api(url, body) {
  const r = await fetch(url, body === undefined ? {} : { method: 'POST', body });
  return r.json();
}
export const load = () => api('/api/users');
export const save = (d) => api('/api/login', d);
