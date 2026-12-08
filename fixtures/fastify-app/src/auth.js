export async function requireAdmin(request, reply) {
  if (request.user?.role !== "admin") reply.code(403).send();
}

export function verifySignature(request) {
  if (request.headers["x-signature"] !== String(request.body.length)) throw new Error("bad signature");
}
