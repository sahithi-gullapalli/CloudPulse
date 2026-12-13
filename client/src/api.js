export async function api(path, { token, body } = {}) {
  const res = await fetch(`/api${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    body: body && JSON.stringify(body),
  });
  const json = await res.json().catch(() => null);
  if (!json?.success) {
    const details = json?.errors?.map((e) => `${e.field}: ${e.message}`).join('. ');
    throw new Error(details || json?.message || 'Cannot reach the server. Is it running?');
  }
  return json.data;
}
