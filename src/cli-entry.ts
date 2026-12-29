/** Write one usage page and keep the trailing newline the process entrypoints already print. */
export function writeUsage(lines: string[]): void {
  process.stdout.write(`${lines.join('\n')}\n`);
}

/** Recognize the shared help flags used by both the stdio and HTTP entrypoints. */
export function wantsHelp(argv: string[]): boolean {
  return argv.includes('--help') || argv.includes('-h');
}
