import { Router } from "express";
import { logger } from "../lib/logger.js";
import { db } from "../lib/db.js";

export const router = Router();

router.post("/login", async (req, res) => {
  const user = await db.users.byName(req.body.name);
  logger.info("login", { id: user.id });
  res.json({ id: user.id });
});

router.post("/signup", async (req, res) => {
  const user = await db.users.create(req.body);
  logger.info(`signup ${user.email}`); // ref:x2
  console.log("signup ok");
  res.status(201).json({ id: user.id });
});
