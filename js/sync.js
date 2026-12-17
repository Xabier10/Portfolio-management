// Sincronización entre dispositivos mediante un Gist secreto de GitHub,
// con los datos cifrados en el navegador (PBKDF2-SHA256 + AES-GCM 256).
// GitHub solo ve un bloque cifrado y la fecha de modificación.
const FILE = 'portfolio.enc.json';
const API = 'https://api.github.com';
const ITER = 250000;

const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function deriveKey(pass, salt) {
  const raw = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: ITER, hash: 'SHA-256' },
    raw,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encrypt(obj, pass) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(pass, salt);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(obj)));
  return { app: 'portfolio-management', v: 1, kdf: 'PBKDF2-SHA256', iter: ITER, modified: obj.modified || Date.now(), salt: b64(salt), iv: b64(iv), data: b64(data) };
}

export async function decrypt(blob, pass) {
  const key = await deriveKey(pass, unb64(blob.salt));
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(blob.iv) }, key, unb64(blob.data));
    return JSON.parse(new TextDecoder().decode(plain));
  } catch {
    throw new Error('Contraseña incorrecta o datos dañados');
  }
}

async function gh(path, token, init = {}) {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    },
  });
  if (!res.ok) {
    const msg = res.status === 401 ? 'token no válido' : res.status === 404 ? 'gist no encontrado (¿permiso "gist" en el token?)' : `HTTP ${res.status}`;
    throw new Error(`GitHub: ${msg}`);
  }
  return res.json();
}

/** Sube el bloque cifrado. Crea el gist (secreto) si no existe. Devuelve el gistId. */
export async function pushRemote({ token, gistId }, blob) {
  const body = JSON.stringify({
    description: 'Portfolio (cifrado)',
    files: { [FILE]: { content: JSON.stringify(blob) } },
    ...(gistId ? {} : { public: false }),
  });
  const g = await gh(gistId ? `/gists/${gistId}` : '/gists', token, { method: gistId ? 'PATCH' : 'POST', body });
  return g.id;
}

export async function pullRemote({ token, gistId }) {
  if (!gistId) return null;
  const g = await gh(`/gists/${gistId}`, token);
  const f = g.files?.[FILE];
  if (!f) return null;
  const content = f.truncated ? await (await fetch(f.raw_url)).text() : f.content;
  return JSON.parse(content);
}

/** Copia de seguridad cifrada en fichero (para guardar en iCloud/Drive/Dropbox). */
export async function encryptedBackup(obj, pass) {
  return JSON.stringify(await encrypt(obj, pass), null, 1);
}
