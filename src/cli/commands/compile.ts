import type { Command } from "commander";
import { notImplemented } from "../../errors";

export function registerCompile(program: Command): void {
  program
    .command("compile <id>")
    .description("Print the two Opengrep rules of one invariant")
    .action(async (id: string) => {
      process.exitCode = await runCompileCommand(process.cwd(), id);
    });
}

export async function runCompileCommand(_root: string, _id: string): Promise<number> {
  throw notImplemented("compile");
}
