import type { Command } from "commander";
import { InvariantError } from "../../errors";
import { accept, acceptAll, interactive, reject } from "../../review";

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

export async function runReviewCommand(root: string, opts: ReviewOptions): Promise<number> {
  const flags = [opts.accept !== undefined, opts.reject !== undefined, opts.acceptAll === true].filter(Boolean);
  if (flags.length > 1) throw new InvariantError("use only one of --accept, --reject and --accept-all");

  if (opts.accept !== undefined) await accept(root, opts.accept);
  else if (opts.reject !== undefined) reject(root, opts.reject);
  else if (opts.acceptAll) await acceptAll(root);
  else if (process.stdin.isTTY && process.stdout.isTTY) await interactive(root);
  else
    throw new InvariantError(
      "review needs a terminal to ask about each candidate; use --accept <id>, --reject <id> or --accept-all",
    );
  return 0;
}
