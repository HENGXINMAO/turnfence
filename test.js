const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { analyze } = require("./turnfence");
const demo = require("./demo.json").messages;
const request = (...ids) => ({
  role: "assistant",
  tool_calls: ids.map((id) => ({ id })),
});
const reply = (id) => ({ role: "tool", tool_call_id: id, content: "hidden" });
const ask = { role: "user", content: "question" };
const use = {
  role: "assistant",
  content: ["a", "b"].map((id) => ({ type: "tool_use", id })),
};
const results = (...ids) => ({
  role: "user",
  content: ids.map((tool_use_id) => ({
    type: "tool_result",
    tool_use_id,
    content: "hidden",
  })),
});
const codes = (messages) => analyze(messages).problems.map((p) => p.code);
test("out of order returns have stable, redacted references", () => {
  const r = analyze({ messages: demo }, { keep: 6 });
  assert.equal(r.ok, true);
  assert.equal(r.matched, 3);
  assert.deepEqual(r.rows[3].results, [2]);
  assert.equal(r.prefix, 1);
  assert.equal(r.plan.proposed, 4);
  assert.equal(r.plan.start, 5);
  assert.equal(r.plan.retained, 5);
  assert.ok(!JSON.stringify(r).includes("north"));
});
test("repeated IDs belong to their own contiguous batch", () => {
  assert.deepEqual(
    codes([request("z"), reply("z"), request("z"), reply("z")]),
    [],
  );
  assert.deepEqual(codes([request("z", "z"), reply("z")]), ["duplicate_call"]);
  assert.deepEqual(codes([request("z"), reply("z"), reply("z")]), [
    "duplicate_result",
  ]);
});
test("a later reply cannot jump over an interruption", () => {
  const r = analyze([request("z"), ask, reply("z")], { keep: 1 });
  assert.deepEqual(
    r.problems.map((x) => x.code),
    ["missing_result", "orphan_result"],
  );
  assert.equal(r.problems[0].path, "/messages/0/tool_calls/0/id");
  assert.equal(r.plan, null);
});
test("unfinished tail, invalid IDs and misplaced fields fail closed", () => {
  assert.deepEqual(codes([request("z")]), ["missing_result"]);
  assert.deepEqual(codes([request(null), reply("")]), [
    "invalid_id",
    "invalid_id",
  ]);
  assert.deepEqual(codes([{ role: "user", tool_calls: [] }]), ["wrong_role"]);
  assert.deepEqual(codes([{ role: "assistant", tool_calls: 42 }]), [
    "invalid_shape",
  ]);
  assert.deepEqual(codes([{ role: "assistant", function_call: {} }]), [
    "unsupported",
  ]);
});
test("Claude requires all results in one user message before other blocks", () => {
  assert.deepEqual(codes([use, results("b", "a")]), []);
  const user = results("b", "a");
  user.content.push({ type: "text", text: "thanks" });
  assert.deepEqual(codes([use, user]), []);
  user.content.reverse();
  assert.deepEqual(codes([use, user]), ["result_order", "result_order"]);
  assert.deepEqual(codes([use, results("a"), results("b")]), [
    "missing_result",
    "orphan_result",
  ]);
  assert.deepEqual(codes([use, results("c", "a")]), [
    "orphan_result",
    "missing_result",
  ]);
});
test("standalone server tool results cannot bypass format detection", () => {
  const msg = {
    role: "assistant",
    content: [{ type: "web_search_tool_result", tool_use_id: "x", content: [] }],
  };
  const r = analyze([msg], { keep: 1 });
  assert.equal(r.format, "anthropic");
  assert.equal(r.ok, false);
  assert.equal(r.plan, null);
  assert.deepEqual(codes([msg]), ["unsupported"]);
  assert.throws(() => analyze([msg], { format: "openai" }), /Conflicting/);
  assert.throws(() => analyze([request("a"), reply("a"), msg]), /Conflicting/);
});
test("mixed protocols, invalid CLI budgets and empty inputs are rejected", () => {
  for (const v of [[request("a"), results("a")], [], [null], { messages: 4 }])
    assert.throws(() => analyze(v));
  assert.throws(() => analyze([ask], { keep: 0 }));
  assert.throws(() => analyze([use], { format: "openai" }));
});
test("budget smaller than final batch never yields a false success", () => {
  const p = analyze([ask, request("a", "b"), reply("a"), reply("b")], {
    keep: 2,
  }).plan;
  assert.equal(p.possible, false);
  assert.equal(p.minimum, 3);
  assert.equal(
    analyze([{ role: "system", content: "" }], { keep: 1 }).plan.possible,
    false,
  );
});
test("exhaustive cuts agree with brute-force validation of every suffix", () => {
  let checked = 0;
  for (const protocol of ["openai", "anthropic"]) {
    for (let pattern = 0; pattern < 32; pattern++) {
      const stream =
        protocol === "openai"
          ? [{ role: "system" }, { role: "developer" }]
          : [];
      for (let bit = 0; bit < 5; bit++) {
        stream.push(ask);
        if (pattern & (1 << bit))
          stream.push(
            ...(protocol === "openai"
              ? [request("x", "y"), reply("y"), reply("x")]
              : [use, results("b", "a")]),
          );
      }
      for (let keep = 1; keep <= stream.length; keep++) {
        const r = analyze(stream, { keep, format: protocol });
        const prefix = stream.slice(0, r.prefix);
        const feasible = [];
        for (
          let j = Math.max(r.prefix, stream.length - keep);
          j < stream.length;
          j++
        ) {
          if (analyze(prefix.concat(stream.slice(j)), { format: protocol }).ok)
            feasible.push(j);
        }
        assert.equal(r.plan.start, feasible[0] ?? stream.length);
        assert.equal(r.plan.possible, feasible.length > 0);
        checked++;
      }
    }
  }
  assert.equal(checked, 784);
});
test("CLI exit codes distinguish blocked replay from malformed input and hide private details", () => {
  function run(input, ...args) {
    return spawnSync(process.execPath, ["cli.js", "-", ...args], {
      cwd: __dirname,
      input,
      encoding: "utf8",
    });
  }
  assert.equal(run(JSON.stringify(demo), "--keep", "6").status, 0);
  const bad = run(JSON.stringify([request("private_id")]), "--json");
  assert.equal(bad.status, 1);
  assert.equal(JSON.parse(bad.stdout).ok, false);
  assert.doesNotMatch(bad.stdout, /private_id/);
  const broken = run("{{ private_body");
  assert.equal(broken.status, 2);
  assert.doesNotMatch(broken.stderr, /private_body/);
});
