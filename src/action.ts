import * as core from "@actions/core";
import { runCheckMode } from "./action/check";
import { runMineMode } from "./action/mine";

const mode = core.getInput("mode") || "check";
try {
  if (mode === "check") process.exitCode = await runCheckMode();
  else if (mode === "mine") process.exitCode = await runMineMode();
  else throw new Error(`unknown mode "${mode}"; use check or mine`);
} catch (err) {
  core.setFailed(err instanceof Error ? err.message : String(err));
  process.exitCode = 2;
}
