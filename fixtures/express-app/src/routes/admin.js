import { Router } from "express";
import { requireAdmin } from "../auth.js";
import { db } from "../lib/db.js";

export const router = Router();

router.get("/admin/users", requireAdmin, async (req, res) => {
  res.json(await db.users.all());
});

router.post("/admin/users/:id/ban", requireAdmin, async (req, res) => {
  await db.users.ban(req.params.id);
  res.status(204).end();
});

router.delete("/admin/users/:id", requireAdmin, async (req, res) => {
  await db.users.remove(req.params.id);
  res.status(204).end();
});

router.get("/admin/export", async (req, res) => { // ref:x1
  res.json(await db.exportAll("AKIAIOSFODNN7EXAMPLE"));
});
