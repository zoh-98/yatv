export async function getApi(path, { signal } = {}) {
  const response = await fetch(`/api/${path}`, { signal, headers: { accept: 'application/json' } });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error ?? 'Something went wrong. Please try again.');
  return body;
}

export function items(body) {
  return Array.isArray(body?.data) ? body.data : Array.isArray(body) ? body : [];
}
