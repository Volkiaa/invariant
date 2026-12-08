import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";

export async function GET() {
  await requireAdmin();
  return Response.json(await db.users.all());
}

export async function POST(request: Request) {
  await requireAdmin();
  return Response.json(await db.users.create(await request.json()));
}
