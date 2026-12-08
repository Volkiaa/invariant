import { logger } from "../lib/logger.js";
import { db } from "../lib/db.js";

export default async function userRoutes(fastify) {
  fastify.post("/signup", async (request) => {
    const user = await db.users.create(request.body);
    logger.info({ id: user.id }, "signup");
    logger.warn("new user " + user.email); // ref:x2
    return { id: user.id };
  });
}
