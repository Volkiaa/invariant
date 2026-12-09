import type { Command } from "commander";
import { notImplemented } from "../../errors";

export function registerInit(program: Command): void {
  program
    .command("init")
    .description("Create .invariant/ in the current repository")
    .action(async () => {
      process.exitCode = await runInit(process.cwd());
    });
}

export async function runInit(_root: string): Promise<number> {
  throw notImplemented("init");
}
