// Serverless admin: the admin code decrypts a signing key on your own device.
// Other players' games verify the signature with the public key, so the code never leaves your headset.
import { ADMIN_KEY } from '../shared/admin-key.js';

const enc = new TextEncoder();
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const msg = peerId => enc.encode('hollowhands-admin:' + peerId);
let priv = null, pub = null;

export const adminUnlocked = () => !!priv;

export async function unlockAdmin(code) {
  try {
    const base = await crypto.subtle.importKey('raw', enc.encode(String(code).toUpperCase()), 'PBKDF2', false, ['deriveKey']);
    const aes = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt: unb64(ADMIN_KEY.salt), iterations: ADMIN_KEY.iter, hash: 'SHA-256' },
      base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
    const pk = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(ADMIN_KEY.iv) }, aes, unb64(ADMIN_KEY.enc));
    priv = await crypto.subtle.importKey('pkcs8', pk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
    return true;
  } catch { return false; }
}

export async function signAdmin(peerId) {
  if (!priv) return null;
  return b64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, priv, msg(peerId)));
}

export async function verifyAdmin(peerId, sig) {
  try {
    pub ??= await crypto.subtle.importKey('jwk', ADMIN_KEY.pub, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, unb64(sig), msg(peerId));
  } catch { return false; }
}
