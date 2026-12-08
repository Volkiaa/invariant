import { requireAdmin } from "../auth.js";
import { db } from "../lib/db.js";

export default async function adminRoutes(fastify) {
  fastify.get("/admin/users", { preHandler: requireAdmin }, async () => db.users.all());

  fastify.post("/admin/users/:id/ban", { preHandler: requireAdmin }, async (request) => {
    await db.users.ban(request.params.id);
    return { ok: true };
  });

  fastify.get("/admin/export", async () => db.exportAll()); // ref:x1
}
