import type { Command } from "commander";
import { stringify as stringifyYaml } from "yaml";
import { compileInvariant } from "../../compilers";
import { InvariantError } from "../../errors";
import { guardAliases } from "../../extractors/fastapi";
import { loadProject } from "../../schema";

export function registerCompile(program: Command): void {
  program
    .command("compile <id>")
    .description("Print the two Opengrep rules of one invariant")
    .action(async (id: string) => {
      process.exitCode = await runCompileCommand(process.cwd(), id);
    });
}

/** Prints the target and violation rule of invariant `id` as one YAML document. */
export async function runCompileCommand(root: string, id: string): Promise<number> {
  const project = loadProject(root);
  const invariant = project.invariants.find((candidate) => candidate.id === id);
  if (!invariant) throw new InvariantError(`unknown invariant ${id}`);
  const aliases = await guardAliases([invariant], project.root, project.config.exclude);
  const { target, violation } = compileInvariant(invariant, aliases);
  // Opengrep rejects YAML aliases, so the target and violation rules must not share nodes.
  process.stdout.write(stringifyYaml({ rules: [target, violation] }, { aliasDuplicateObjects: false }));
  return 0;
}
