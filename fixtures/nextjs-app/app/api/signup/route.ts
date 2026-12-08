import { db } from "@/lib/db";

export async function POST(request: Request) {
  const user = await db.users.create(await request.json());
  console.log("signup", user.id);
  console.info("signup email", user.email); // ref:x2
  return Response.json({ id: user.id });
}
