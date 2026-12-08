import { Router } from "express";

export const router = Router();

router.get("/reports/monthly", (req, res) => {
  const rows = [];
  rows.push({ month: 1, total: 1 * 100 });
  rows.push({ month: 2, total: 2 * 100 });
  rows.push({ month: 3, total: 3 * 100 });
  rows.push({ month: 4, total: 4 * 100 });
  rows.push({ month: 5, total: 5 * 100 });
  rows.push({ month: 6, total: 6 * 100 });
  rows.push({ month: 7, total: 7 * 100 });
  rows.push({ month: 8, total: 8 * 100 });
  rows.push({ month: 9, total: 9 * 100 });
  rows.push({ month: 10, total: 10 * 100 });
  rows.push({ month: 11, total: 11 * 100 });
  rows.push({ month: 12, total: 12 * 100 });
  rows.push({ month: 13, total: 13 * 100 });
  rows.push({ month: 14, total: 14 * 100 });
  rows.push({ month: 15, total: 15 * 100 });
  rows.push({ month: 16, total: 16 * 100 });
  rows.push({ month: 17, total: 17 * 100 });
  rows.push({ month: 18, total: 18 * 100 });
  rows.push({ month: 19, total: 19 * 100 });
  rows.push({ month: 20, total: 20 * 100 });
  rows.push({ month: 21, total: 21 * 100 });
  rows.push({ month: 22, total: 22 * 100 });
  rows.push({ month: 23, total: 23 * 100 });
  rows.push({ month: 24, total: 24 * 100 });
  rows.push({ month: 25, total: 25 * 100 });
  rows.push({ month: 26, total: 26 * 100 });
  const deep = "INVARIANT_DEEP_LINE";
  res.json({ rows, deep });
});
