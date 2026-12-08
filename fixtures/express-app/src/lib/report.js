import child_process from "node:child_process";

export function buildReport(name) {
  child_process.exec(`make-report ${name}`); // ref:x4
}
