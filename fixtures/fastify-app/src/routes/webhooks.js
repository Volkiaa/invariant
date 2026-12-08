import { verifySignature } from "../auth.js";

export default async function webhookRoutes(fastify) {
  fastify.post("/webhooks/stripe", async (request) => {
    verifySignature(request);
    const event = JSON.parse(request.body);
    return { type: event.type };
  });

  fastify.post("/webhooks/github", async (request) => {
    const event = JSON.parse(request.body); // ref:x3
    verifySignature(request);
    return { type: event.type };
  });
}
