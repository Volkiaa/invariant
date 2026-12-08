export const logger = { info: (...args) => process.stdout.write(`${JSON.stringify(args)}\n`) };
