import type { Command } from "commander";
import { notImplemented } from "../../errors";

export function registerMcp(program: Command): void {
  program
    .command("mcp")
    .description("Start the MCP server on stdio")
    .action(async () => {
      process.exitCode = await runMcpCommand(process.cwd());
    });
}

export async function runMcpCommand(_root: string): Promise<number> {
  throw notImplemented("mcp");
}
