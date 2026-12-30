// Shared by the static inspector and Node. Only structural metadata leaves analyze().
const TurnFence = (() => {
  const notes = {
    invalid_role: "Use a supported message role.",
    wrong_role: "Move the tool field to the correct role.",
    duplicate_call: "Two calls in this batch share an ID.",
    duplicate_result: "This call already has a result in the batch.",
    orphan_result: "No matching call in the immediately preceding batch.",
    missing_result: "Restore this result before replaying the history.",
    result_order: "Put all tool_result blocks before other user content.",
    invalid_id: "Use a nonempty string as the call ID.",
    invalid_shape: "Expected an array of tool calls.",
    unsupported: "Legacy function or server-side tool records are unsupported.",
  };
  const record = (x) =>
    x !== null && typeof x === "object" && !Array.isArray(x);
  const blocks = (x) => (Array.isArray(x?.content) ? x.content : []);
  const valid = (id) => typeof id === "string" && id.trim().length > 0;
  const serverBlock = (type) =>
    type === "server_tool_use" ||
    (typeof type === "string" && type.endsWith("_tool_result"));
  function analyze(input, { format = "auto", keep } = {}) {
    const messages = Array.isArray(input) ? input : input?.messages;
    if (!Array.isArray(messages) || !messages.length || !messages.every(record))
      throw Error("Expected a nonempty messages array of objects.");
    if (keep !== undefined && (!Number.isSafeInteger(keep) || keep < 1))
      throw Error("Keep must be a positive integer.");
    const chat = messages.some(
      (m) => "tool_calls" in m || "tool_call_id" in m || m.role === "tool",
    );
    const claude = messages.some((m) =>
      blocks(m).some(
        (b) =>
          b?.type === "tool_use" ||
          b?.type === "tool_result" ||
          serverBlock(b?.type),
      ),
    );
    if (format === "auto") format = claude ? "anthropic" : "openai";
    if (!["openai", "anthropic"].includes(format))
      throw Error("Unknown format.");
    const anthropic = format === "anthropic";
    if ((chat && anthropic) || (claude && !anthropic))
      throw Error("Conflicting tool formats. Inspect one provider at a time.");
    const roles = anthropic
      ? ["user", "assistant"]
      : ["developer", "system", "user", "assistant", "tool"];
    const rows = messages.map((m, i) => ({
      index: i,
      role: roles.includes(m.role) ? m.role : "unknown",
      calls: [],
      results: [],
    }));
    const problems = [],
      batches = [];
    const issue = (code, index, path, ref = null) =>
      problems.push({ code, index, path, ref, hint: notes[code] });
    let batch = null,
      serial = 0,
      matched = 0;
    function finish() {
      if (!batch) return;
      for (const call of batch.ids.values()) {
        if (!call.seen)
          issue("missing_result", batch.info.start, call.path, call.ref);
      }
      batch = null;
    }
    for (const [i, m] of messages.entries()) {
      const row = rows[i],
        root = "/messages/" + i;
      if (row.role === "unknown") issue("invalid_role", i, root + "/role");
      if (m.function_call != null)
        issue("unsupported", i, root + "/function_call");
      const calls = [],
        results = [];
      if (anthropic) {
        let other = false;
        for (const [j, b] of blocks(m).entries()) {
          const path = root + "/content/" + j;
          if (b?.type === "tool_result") {
            if (other) issue("result_order", i, path);
            if (m.role !== "user") issue("wrong_role", i, path);
            else
              results.push({ id: b.tool_use_id, path: path + "/tool_use_id" });
          } else {
            other = true;
            if (b?.type === "tool_use") {
              if (m.role !== "assistant") issue("wrong_role", i, path);
              else calls.push({ id: b.id, path: path + "/id" });
            } else if (serverBlock(b?.type))
              issue("unsupported", i, path);
          }
        }
      } else {
        if (m.tool_calls != null) {
          if (!Array.isArray(m.tool_calls))
            issue("invalid_shape", i, root + "/tool_calls");
          else if (m.role !== "assistant")
            issue("wrong_role", i, root + "/tool_calls");
          else
            m.tool_calls.forEach((c, j) =>
              calls.push({
                id: c?.id,
                path: root + "/tool_calls/" + j + "/id",
              }),
            );
        }
        if (m.role === "tool")
          results.push({ id: m.tool_call_id, path: root + "/tool_call_id" });
        else if (m.tool_call_id != null)
          issue("wrong_role", i, root + "/tool_call_id");
      }
      if (!results.length) finish();
      for (const { id, path } of results) {
        const call = batch?.ids.get(id);
        row.results.push(call?.ref ?? null);
        if (!valid(id)) issue("invalid_id", i, path);
        else if (!call) issue("orphan_result", i, path);
        else if (call.seen) issue("duplicate_result", i, path, call.ref);
        else {
          call.seen = true;
          matched++;
          batch.info.end = i;
        }
      }
      // All Claude results belong in one user turn. Chat uses one message per result.
      if (anthropic && results.length) finish();
      if (calls.length) {
        const info = { start: i, end: i, size: calls.length };
        batch = { info, ids: new Map() };
        batches.push(info);
        for (const { id, path } of calls) {
          const ref = ++serial;
          row.calls.push(ref);
          if (!valid(id)) issue("invalid_id", i, path, ref);
          else if (batch.ids.has(id)) issue("duplicate_call", i, path, ref);
          else batch.ids.set(id, { ref, path, seen: false });
        }
      }
    }
    finish();
    let prefix = 0;
    while (["system", "developer"].includes(rows[prefix]?.role)) prefix++;
    const n = messages.length;
    const report = {
      format,
      ok: !problems.length,
      count: n,
      calls: serial,
      matched,
      prefix,
      rows,
      batches,
      problems,
      plan: null,
    };
    if (keep !== undefined && report.ok) {
      const proposed = Math.max(prefix, n - keep);
      const split = batches.find(
        (b) => b.start < proposed && proposed <= b.end,
      );
      const start = split ? split.end + 1 : proposed;
      report.plan = {
        keep,
        proposed,
        start,
        retained: n - start,
        split: split ?? null,
        possible: start < n,
        minimum: split && start === n ? n - split.start : null,
      };
    }
    return report;
  }
  return { analyze };
})();
if (typeof module !== "undefined" && module.exports) module.exports = TurnFence;
