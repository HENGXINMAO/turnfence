# TurnFence

**Find the longest suffix of an agent conversation that fits a message budget without cutting a tool call away from its results.**

[中文速览](#中文速览) · [Try the fixture](demo.json) · [Inspect the algorithm](turnfence.js) · [Tests](test.js)

A naive `messages.slice(-6)` on the included conversation keeps a result at index 4 and drops the assistant that requested it at index 2. TurnFence moves the boundary to 5, keeps the leading system instruction and leaves the original conversation untouched.

![The offline inspector moves the cut past a pair of parallel calls](preview.png)

## Try it in 30 seconds

Download this repository and open **index.html** in a modern browser. Drag the budget from 6 to 8. Both parallel results come back into view. Choose **Missing result** to inspect an interrupted run. **Load JSON** accepts an array or an object with a `messages` array. The inspector runs on your device with no server, analytics or dependencies. Its import limit is 2 MiB and 2,000 messages.

For CI or local automation use Node.js 20+ in the project folder.

```sh
node cli.js demo.json --keep 6
node cli.js demo.json --keep 6 --json
node --test test.js
```

```text
PAIRED  openai  10 messages  3/3 matched
Cut crosses batch [2, 4].
Keep prefix [0, 1) and suffix [5, 10).
```

Use `-` for standard input. With no `--keep`, only the call pairs are checked. Plain text histories default to Chat Completions. Choose `--format anthropic` or `--format openai` to override detection.

| Exit | Meaning |
| --- | --- |
| 0 | All calls have exactly one result. Any requested cut is feasible, possibly adjusted. |
| 1 | A pairing rule failed, or no complete nonempty suffix fits. |
| 2 | Invalid arguments, unreadable JSON, malformed envelope or mixed formats. |

## Embed the checker

```js
const { analyze } = require("./turnfence");
const { messages } = require("./demo.json");
const report = analyze(messages, { keep: 6 });
if (report.ok && report.plan.possible) {
  const preview = [
    ...messages.slice(0, report.prefix),
    ...messages.slice(report.plan.start),
  ];
  console.log(preview.length); // 6 including the pinned header
}
```

Indices are zero-based. Paths refer to a normalized `{messages: [...]}` envelope. `ok` describes the input. Check `plan.possible` separately for budget feasibility. Reports replace original call IDs with sequential numbers. They exclude prompts, tool names, arguments and results. Structure and counts can still be sensitive.

## What the checker guarantees

- **Chat Completions** — a batch begins with assistant `tool_calls`. Consecutive `tool` messages can answer in any order. An unrelated message closes the batch. See [function calling](https://developers.openai.com/api/docs/guides/function-calling).
- **Anthropic Messages** — all assistant `tool_use` blocks must be answered at the beginning of the next user message. See [parallel tool use](https://platform.claude.com/docs/en/agents-and-tools/tool-use/parallel-tool-use).
- Within each batch, a map tracks unique IDs and consumed results. An unmatched call, stray result, duplicate or invalid ID blocks the plan. An in-flight call also fails this check. Wait until the batch finishes before inspecting a replay.
- Leading system and developer messages stay pinned outside the budget. Each complete batch covers one closed interval. If the naive cut crosses one, any earlier cut exceeds the budget and every cut inside it breaks pairing. The first position after that interval is therefore the longest eligible suffix. Runtime and report space are linear in messages and tool blocks.
- Tests compare the planner to enumeration across 784 budget and conversation combinations, including reordered results and multiple batches.

This is a structural check for completed client-side tool exchanges. It cannot establish semantic coherence, count tokens, validate whole provider payloads, or guarantee provider acceptance. Review the retained context, especially a suffix starting with an assistant reply. Streaming deltas, the Responses API, server tools and legacy function messages are outside its scope. No tool is executed, and no result is invented.

## 中文速览

Agent 重试或压缩历史时，按条数截取最后几条消息，可能只留下工具结果，丢掉发起调用的消息。TurnFence 离线检查工具调用与结果的配对，标出缺失、重复和错位，并计算给定消息条数下能完整保留的最长后缀。打开 `index.html` 可直接试用。在流水线里运行 `node cli.js demo.json --keep 6 --json` 可获得结构化报告。工具不会调用模型或修改原始历史。

## License

[MIT](LICENSE) · HENGXINMAO
