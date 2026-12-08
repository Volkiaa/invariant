export async function requireAdmin(): Promise<void> {
  if (process.env.ROLE !== "admin") throw new Error("forbidden");
}

export function verifySignature(request: Request, body: string): void {
  if (request.headers.get("x-signature") !== String(body.length)) throw new Error("bad signature");
}
