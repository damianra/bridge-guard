// requireAuth: exige `Authorization: Bearer <jwt>` válido y con
// token_version al día. Deja req.usuario = {id, email, nombre, rol}.
import { usuarioParaToken, verificarAccessToken } from '../models/auth.js';

export async function requireAuth(req, res, next) {
  const header = req.headers.authorization ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) {
    return res.status(401).json({ error: 'autenticación requerida' });
  }
  try {
    const payload = await verificarAccessToken(token);
    const usuario = await usuarioParaToken(payload);
    if (!usuario) {
      return res.status(401).json({ error: 'sesión inválida o expirada' });
    }
    req.usuario = usuario;
    next();
  } catch {
    res.status(401).json({ error: 'sesión inválida o expirada' });
  }
}

// requireRole('ADMIN') corre DESPUÉS de requireAuth — 403 si el rol
// de req.usuario no está en la lista.
export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.usuario || !roles.includes(req.usuario.rol)) {
      return res.status(403).json({ error: 'permisos insuficientes' });
    }
    next();
  };
}
