import type { Command } from "commander";
import { startMcpServer } from "../../mcp";

export function registerMcp(program: Command): void {
  program
    .command("mcp")
    .description("Start the MCP server on stdio")
    .action(async () => {
      process.exitCode = await runMcpCommand(process.cwd());
    });
}

export async function runMcpCommand(root: string): Promise<number> {
  await startMcpServer(root);
  return 0;
}
