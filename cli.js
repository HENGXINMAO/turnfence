#!/usr/bin/env node
const { readFileSync } = require("node:fs");
const { analyze } = require("./turnfence");
const usage =
  "node cli.js FILE|- [--format auto|openai|anthropic] [--keep N] [--json]";
function main([file, ...args]) {
  if (file === "--help") {
    console.log(usage);
    return 0;
  }
  if (!file || file.startsWith("--")) throw Error(usage);
  let json = false;
  const opts = {};
  while (args.length) {
    const arg = args.shift();
    if (arg === "--json") json = true;
    else if (arg === "--format" && args.length) opts.format = args.shift();
    else if (arg === "--keep" && /^\d+$/.test(args[0]))
      opts.keep = Number(args.shift());
    else throw Error(usage);
  }
  let data;
  try {
    data = JSON.parse(
      readFileSync(file === "-" ? 0 : file, "utf8").replace(/^\uFEFF/, ""),
    );
  } catch {
    throw Error("Cannot read input as UTF-8 JSON.");
  }
  const r = analyze(data, opts);
  if (json) console.log(JSON.stringify(r, null, 2));
  else {
    console.log(
      (r.ok ? "PAIRED" : "CHECK") +
        "  " +
        r.format +
        "  " +
        r.count +
        " messages  " +
        r.matched +
        "/" +
        r.calls +
        " matched",
    );
    for (const p of r.problems)
      console.log(p.code + "  " + p.path + "  " + p.hint);
    if (r.plan) {
      const p = r.plan;
      if (p.split)
        console.log(
          "Cut crosses batch [" + p.split.start + ", " + p.split.end + "].",
        );
      console.log(
        p.possible
          ? "Keep prefix [0, " +
              r.prefix +
              ") and suffix [" +
              p.start +
              ", " +
              r.count +
              ")."
          : "No whole suffix fits. Try --keep " +
              (p.minimum ?? "with a non-header message") +
              ".",
      );
    }
  }
  return r.ok && r.plan?.possible !== false ? 0 : 1;
}
try {
  process.exitCode = main(process.argv.slice(2));
} catch (e) {
  console.error(e.message);
  process.exitCode = 2;
}
