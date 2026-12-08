import { verifySignature } from "@/lib/auth";

export async function POST(request: Request) {
  const body = await request.text();
  verifySignature(request, body);
  const event = JSON.parse(body);
  return Response.json({ type: event.type });
}
