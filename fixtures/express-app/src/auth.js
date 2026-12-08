export function requireAdmin(req, res, next) {
  if (req.user?.role !== "admin") return res.status(403).end();
  next();
}

export function verifySignature(req) {
  if (req.get("x-signature") !== sign(req.body)) throw new Error("bad signature");
}

function sign(body) {
  return String(body.length);
}
