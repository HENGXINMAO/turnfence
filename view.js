const $ = (id) => document.getElementById(id);
const call = (...ids) => ({
  role: "assistant",
  tool_calls: ids.map((id) => ({ id })),
});
const reply = (tool_call_id) => ({ role: "tool", tool_call_id });
const user = { role: "user" },
  answer = { role: "assistant" };
const good = [
  { role: "system" },
  user,
  call("a", "b"),
  reply("b"),
  reply("a"),
  answer,
  user,
  call("c"),
  reply("c"),
  answer,
];
const examples = {
  good,
  bad: good.filter((_, i) => i !== 4),
  claude: [
    user,
    {
      role: "assistant",
      content: ["x", "y"].map((id) => ({ type: "tool_use", id })),
    },
    {
      role: "user",
      content: ["y", "x"].map((tool_use_id) => ({
        type: "tool_result",
        tool_use_id,
      })),
    },
    answer,
    user,
    answer,
  ],
};
let current, report;
function item(tag, css, text) {
  const el = document.createElement(tag);
  el.className = css;
  el.textContent = text;
  return el;
}
function render() {
  const keep = Number($("keep").value);
  const r = TurnFence.analyze(current, { keep });
  report = r;
  const p = r.plan;
  $("value").textContent = keep;
  $("provider").textContent =
    (r.format === "anthropic" ? "ANTHROPIC" : "CHAT") + " / " + r.count;
  $("meter").textContent =
    r.matched +
    " of " +
    r.calls +
    " calls matched · " +
    r.batches.length +
    " batches";
  $("keep").disabled = !r.ok;
  const errors = new Set(r.problems.map((x) => x.index));
  $("trace").replaceChildren();
  for (const row of r.rows) {
    const i = row.index,
      pin = i < r.prefix,
      drop = !pin && p && i < p.start;
    const cut = p && i === p.start && p.start > r.prefix;
    const li = item(
      "li",
      (errors.has(i) ? "warn" : drop ? "drop" : "") + (cut ? " cut" : ""),
      "",
    );
    const badge = errors.has(i) ? "!" : pin ? "◆" : drop ? "○" : "●";
    const refs = row.calls.length ? row.calls : row.results;
    let right = refs.length
      ? (row.calls.length ? "Call  " : "Result  ") +
        refs
          .slice(0, 6)
          .map((v) => (v ? "#" + v : "?"))
          .join("  ") +
        (refs.length > 6 ? " +" + (refs.length - 6) : "")
      : pin
        ? "Pinned"
        : cut
          ? "Keep from here"
          : "";
    li.append(
      item("span", "num", String(i).padStart(2, "0")),
      item("span", "mark", badge),
      item("span", "", row.role[0].toUpperCase() + row.role.slice(1)),
      item("span", "refs", right),
    );
    $("trace").append(li);
  }
  $("flag").parentElement.classList.toggle("alert", !p?.possible || !!p.split);
  $("flag").textContent = !p
    ? "REPLAY BLOCKED"
    : !p.possible
      ? "NO SAFE SUFFIX"
      : p.split
        ? "CUT ADJUSTED"
        : "PAIRING INTACT";
  $("headline").textContent = !p
    ? r.problems.length + " pairing issue" + (r.problems.length > 1 ? "s" : "")
    : !p.possible
      ? "No full suffix fits"
      : p.retained + " kept · " + r.prefix + " pinned";
  $("why").textContent = !p
    ? "Resolve the findings before trimming."
    : !p.possible
      ? p.minimum
        ? "Increase your budget to at least " + p.minimum + "."
        : "Add a non-header message."
      : p.split
        ? "Starting at " +
          p.proposed +
          " splits the batch at " +
          p.split.start +
          "–" +
          p.split.end +
          ". Start at " +
          p.start +
          " to keep the remaining calls intact."
        : "Keep from index " +
          p.start +
          " through " +
          (r.count - 1) +
          ". No batch crosses this cut.";
  $("problems").replaceChildren();
  for (const x of r.problems.slice(0, 12)) {
    const div = item("div", "issue", "");
    div.append(
      item("strong", "", x.code),
      item("code", "", x.path),
      item("p", "", x.hint),
    );
    $("problems").append(div);
  }
  if (r.problems.length > 12)
    $("problems").append("See the report for all findings.");
}
function load(data, keep) {
  const r = TurnFence.analyze(data);
  if (r.count > 2000) throw Error("Too many messages.");
  current = data;
  $("keep").max = Math.max(1, r.count - r.prefix);
  $("keep").value = keep ?? r.count;
  render();
}
$("example").onchange = (e) => {
  if (examples[e.target.value])
    load(examples[e.target.value], e.target.value === "claude" ? 4 : 6);
};
$("keep").oninput = render;
$("load").onclick = () => {
  $("error").textContent = "";
  $("dialog").showModal();
};
$("dialog").onclose = () => {
  $("file").value = "";
  $("source").value = "";
};
$("close").onclick = () => $("dialog").close();
const max = 2 * 1024 * 1024;
$("file").onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  $("source").value = "";
  $("error").textContent = "";
  if (file.size > max) {
    $("error").textContent = "File exceeds 2 MiB.";
    return;
  }
  try {
    $("source").value = await file.text();
  } catch {
    $("error").textContent = "File could not be read.";
  }
};
$("apply").onclick = () => {
  try {
    const text = $("source").value;
    if (new Blob([text]).size > max) throw Error("Input exceeds 2 MiB.");
    load(JSON.parse(text.replace(/^\uFEFF/, "")));
    if (!$("custom")) {
      const opt = new Option("Imported history", "custom");
      opt.id = "custom";
      opt.disabled = true;
      $("example").add(opt);
    }
    $("example").value = "custom";
    $("dialog").close();
  } catch (e) {
    $("error").textContent =
      e instanceof SyntaxError
        ? "Invalid JSON. Check commas and quotes."
        : e.message;
  }
};
$("save").onclick = () => {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }),
  );
  link.download = "turnfence-report.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
};
load(good, 6);
