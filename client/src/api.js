export async function api(path, { token, body, method } = {}) {
  const requestMethod = method || (body === undefined ? 'GET' : 'POST');
  const res = await fetch(`/api${path}`, {
    method: requestMethod,
    headers: {
      ...(body !== undefined && { 'Content-Type': 'application/json' }),
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  let json;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  if (!json?.success) {
    const details = json?.errors?.map((e) => `${e.field}: ${e.message}`).join('. ');
    const error = new Error(details || json?.message || 'Cannot reach the server. Is it running?');
    error.status = res.status;
    throw error;
  }
  return json.data;
}
