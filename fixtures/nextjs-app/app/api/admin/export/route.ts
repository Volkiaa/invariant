import { db } from "@/lib/db";

export async function GET() { // ref:x1
  return Response.json(await db.exportAll());
}
