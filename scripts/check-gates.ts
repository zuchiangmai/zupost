import fs from "node:fs";
import path from "node:path";

const ROOTS = ["entrypoints", "src", "scripts", "test"];

function collectTsFiles(dir: string, acc: string[]): void {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectTsFiles(full, acc);
    } else if (entry.isFile() && /\.(?:ts|tsx)$/.test(entry.name)) {
      acc.push(full);
    }
  }
}

function findCommentLine(source: string): number | undefined {
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let inRegex = false;
  let escaped = false;
  let line = 1;

  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === "\n") {
      line += 1;
      inRegex = false;
      escaped = false;
      continue;
    }
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      if (inSingle || inDouble || inTemplate || inRegex) escaped = true;
      continue;
    }
    if (inSingle) {
      if (ch === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (ch === '"') inDouble = false;
      continue;
    }
    if (inTemplate) {
      if (ch === "`") inTemplate = false;
      continue;
    }
    if (inRegex) {
      if (ch === "/") inRegex = false;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      continue;
    }
    if (ch === "`") {
      inTemplate = true;
      continue;
    }
    if (ch === "/" && (next === "/" || next === "*")) {
      return line;
    }
    if (ch === "/") {
      const prev = source.slice(0, i).trimEnd().at(-1) ?? "";
      if ("=(,[!:?&|;{".includes(prev)) {
        inRegex = true;
      }
    }
  }
  return undefined;
}

const files: string[] = [];
const configPath = path.resolve(process.cwd(), "wxt.config.ts");
if (fs.existsSync(configPath)) files.push(configPath);
for (const r of ROOTS) {
  collectTsFiles(path.resolve(process.cwd(), r), files);
}

const failures: string[] = [];
const escapePattern = new RegExp("\\bas\\s+(?:any|unknown|never)\\b");

for (const file of files) {
  const rel = path.relative(process.cwd(), file);
  const content = fs.readFileSync(file, "utf8");
  const commentLine = findCommentLine(content);
  if (commentLine !== undefined) {
    failures.push(`${rel}:${commentLine}: inline comments are forbidden. Fix: remove comment and express intent via types or names.`);
  }
  const lines = content.split("\n");
  for (let idx = 0; idx < lines.length; idx += 1) {
    const ln = lines[idx] ?? "";
    if (escapePattern.test(ln)) {
      failures.push(`${rel}:${idx + 1}: type escape cast is forbidden. Fix: narrow with a type guard.`);
    }
  }
}

if (failures.length > 0) {
  for (const msg of failures) {
    process.stderr.write(`${msg}\n`);
  }
  process.exit(1);
}

process.stdout.write(`ok  gates passed (${files.length} files checked)\n`);
