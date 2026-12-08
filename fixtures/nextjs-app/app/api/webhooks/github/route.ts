import { verifySignature } from "@/lib/auth";

export async function POST(request: Request) {
  const body = await request.text();
  const event = JSON.parse(body); // ref:x3
  verifySignature(request, body);
  return Response.json({ type: event.type });
}
