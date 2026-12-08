import { Router } from "express";
import { verifySignature } from "../auth.js";
import { handle } from "../lib/events.js";

export const router = Router();

router.post("/webhooks/stripe", (req, res) => {
  verifySignature(req);
  const event = JSON.parse(req.body);
  handle(event);
  res.status(200).end();
});

router.post("/webhooks/github", (req, res) => {
  const event = JSON.parse(req.body); // ref:x3
  verifySignature(req);
  handle(event);
  res.status(200).end();
});
