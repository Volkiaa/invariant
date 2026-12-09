import type { Command } from "commander";
import { notImplemented } from "../../errors";

export interface ReviewOptions {
  accept?: string;
  reject?: string;
  acceptAll?: boolean;
}

export function registerReview(program: Command): void {
  program
    .command("review")
    .description("Accept or reject candidate invariants")
    .option("--accept <id>", "accept one candidate")
    .option("--reject <id>", "reject one candidate or invariant")
    .option("--accept-all", "accept all candidates")
    .action(async (opts: ReviewOptions) => {
      process.exitCode = await runReviewCommand(process.cwd(), opts);
    });
}

export async function runReviewCommand(_root: string, _opts: ReviewOptions): Promise<number> {
  throw notImplemented("review");
}
