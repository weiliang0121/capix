# @weiliang0121/capix-tool

用 `prepareToolCalls` 从声明生成模型工具目录，逐项核验模型提议。需要完整串行循环时，`Tool` 预设在这套能力之上登记 Node 或 Group，执行调用并将反馈写回同一个交换起点。

## 安装与入口

包使用 ESM，附带 TypeScript 类型声明。完整回归在 Node.js 22.23.2 上运行，支持范围为 Node.js `>=22.23.2`。其他 JavaScript 宿主按使用的入口配置所需能力。[宿主能力与验证范围](https://github.com/weiliang0121/capix/blob/main/docs/host-platforms.md)

```sh
npm install @weiliang0121/capix-tool
```

- `@weiliang0121/capix-tool/calls` 提供 `prepareToolCalls`、声明与预检类型、`assertToolFeedbackBytes`、`assertToolOutputBytes` 和 `ToolBudgetError`。
- `@weiliang0121/capix-tool` 导出相同的 Tool Call 能力，另提供 `Tool` 预设、模型资源端点、预算及恢复契约。

下文的结构定义与资源登记示例还直接导入 Zod、结构、资源、运行时、交互和两个模型包。在使用这两个示例的项目中一并安装这些依赖。

```sh
npm install zod@4.6.5 @weiliang0121/capix-structure @weiliang0121/capix-resources @weiliang0121/capix-runtime @weiliang0121/capix-interaction @weiliang0121/capix-model-provider @weiliang0121/capix-model-exchanges
```

## 独立使用 Tool Call

`prepareToolCalls({ tools, policyVersion, imageContext? })` 只需每项的 `description` 和 Zod `input`。也可以直接传入已有的 `ToolMembers` 作为 `tools`。准备阶段只提取模型声明，不登记成员、不运行结果映射。独立工具名遵守模型协议，完整预设另有结构成员名限制。

- `catalog.tools` 用于模型请求，完整的 `catalog` 可传给 `ModelExchanges.begin`。目录是固定数据，不包含节点或函数。
- `checkToolCall(call)` 同步检查一条由 Provider 接纳的原生调用。通过时返回 `{ kind: 'accepted', name, input }`，TypeScript 可按名称收窄参数。拒绝时返回 `{ kind: 'rejected', result }`，其中 `result` 是下文的预检错误反馈。
- 通过预检只说明名称和参数符合声明。调用方负责绑定相应成员、复核授权、决定批次策略、执行和闭合反馈。预检不会产生子调用接纳回执。
- `assertToolFeedbackBytes(call.id, result, { maxFeedbackBytes })` 校验包含调用 ID 的完整反馈 JSON 字节数，成功时返回原结果。执行结果和预检拒绝都可检查。限额由调用方根据成员与全局预算确定。

独立目录摘要覆盖声明顺序、公开 Schema、预检版本、`policyVersion` 和图片策略。Schema 和闭包行为由作者维护，变更细化规则或自定义策略时应更新 `policyVersion`。完整预设沿用自己的摘要，另核对成员、预算、推进和恢复契约。两种目录的模型声明可以相同，摘要不可互换。

[可运行示例](https://github.com/weiliang0121/capix/blob/main/examples/tool-calls.mjs) 展示了普通 Group 如何在第一项执行前拒绝存在无效参数的批次。

## 使用完整 Tool 预设

```ts
import { z } from 'zod';
import { Node, Scene } from '@weiliang0121/capix-structure';
import { Tool } from '@weiliang0121/capix-tool';

const lookup = new Node<{ word: string }, string>({
  run: (work) => (work.input.word === 'hello' ? '你好' : work.input.word),
});
const answer = new Tool({
  policyVersion: 'dictionary.v1',
  tools: {
    lookup: {
      node: lookup,
      description: 'Look up a Chinese translation.',
      input: z.strictObject({ word: z.string() }),
      result: { succeeded: (text) => ({ status: 'ok', content: [{ kind: 'text', text }] }) },
    },
  },
});
const scene = new Scene(answer);
```

`tools` 的键同时是模型工具名和成员选择名，不再逐项调用 `tool()` 工厂或重复 `add`。`input` 必须与成员输入类型匹配，成功映射参数从成员输出推导为 `Stable<Output>`。提前定义登记项时可用 `satisfies ToolMember<typeof lookup>` 保持类型检查。

参数 Schema 应返回与原始参数等值的普通数据对象，嵌套字段也使用数据属性。自定义解析结果带 getter 时，Node 的预检可能读取 getter 并通过，随后在固定子调用输入时失败。通用入口在预检时就拒绝访问器。两条路径均在工具执行前终止。[参数接纳契约](https://github.com/weiliang0121/capix/blob/main/docs/native-tool-integration.md)

参数 Schema 只校验，不做默认填充、转换或移除字段。非法 JSON、未知工具和 Schema 不匹配形成明确错误反馈，不创建工具子调用。Schema 自身故障及改变参数的解析结果会终止推进。工具的普通业务失败只有提供 `result.failed` 才转成反馈；取消、CP、资源持久化等受保护故障不进入业务失败映射。映射必须纯、无副作用；允许异步，但恢复可能重新执行尚未保存接纳的映射。

预检错误反馈是 `status: 'error'` 的 JSON 文本，保留 `code`、通用 `message`，并标记 `stage: 'preflight'`、`executed: false`。Schema 不匹配还包含 `issues` 和 `truncated`：每项给出 `path`、静态 `reason`，类型不匹配时可给出白名单内的 `expected` 类型。不会回传参数值、原始参数、Zod 自定义消息、候选枚举值或未登记键。

`path` 只沿构造时固定的公开 JSON Schema 的直接 `properties` / 数组 `items` 读取，数组下标表示为 `'*'`；动态 record 键、组合分支、引用或不能安全定位的路径停在已确认前缀，`pathTruncated: true` 表示省略后续部分。最多 6 项、每条路径最多 4 段、字段名最多 64 个 UTF-16 单元；`{ issues, truncated }` 的 JSON UTF-8 编码不超过 2048 字节，超限从尾部移除。`truncated` 表示未包含全部问题。作者配置的更小反馈预算仍可拒绝这些反馈，不会扩大预算或自动执行、修正、重试工具。

预检反馈在恢复时按相同规则重新核对。当前目录固定 `precheckVersion: 5`，覆盖原生对象参数、按协议估算的传输预算和图片投影预留。此前目录的 CP 在执行前拒绝恢复，原材料保持原样。

构造时固定登记和配置，一棵结构内每个成员实例唯一。`policyVersion` 由作者维护，覆盖 JSON Schema 无法表示的细化判断和映射行为。目录摘要还包含 Schema、成员顺序/种类/CP 契约及预算。Zod 升级可能改变摘要并拒绝原 CP 恢复。

## 普通资源登记

```ts
import { Resource } from '@weiliang0121/capix-resources';
import { Resources, Runner } from '@weiliang0121/capix-runtime';
import { Interactions } from '@weiliang0121/capix-interaction';
import { requireModelRequest, requireModelReply } from '@weiliang0121/capix-model-provider';
import { ModelExchanges, ModelExchangeResource } from '@weiliang0121/capix-model-exchanges';
import { ToolModelResource } from '@weiliang0121/capix-tool';

// provider 是给当前模型端点配置的同一个发送与检查实例。
const contract = { key: 'app.model.v1', request: requireModelRequest, reply: requireModelReply };
const interactions = new Interactions().register(contract, { send: (request) => provider.complete(request) });
const exchanges = new ModelExchanges();
const resources = new Resources().register(new Resource(exchanges), ModelExchangeResource).register(new Resource({ exchanges, channel: interactions.bind(contract), inspection: provider }), ToolModelResource);
const runner = new Runner(scene, resources).build();
const text = await runner.run({ request: { messages: [{ role: 'user', content: 'Translate hello.' }] } });
```

交换资源管理固定内容；模型资源使用该实体重建请求，经独立 Interaction 发送/等待。两次登记必须使用同一个实体。没有父输入 capture、专用 installer 或隐藏的按次供给对象。每次 Tool 调用创建独立起点，多个调用可共享实体而不混用交换顺序；共享实体的存量上限仍共同计费。

输入 `{ request }` 接受固定前缀 `messages` 以及 toolChoice、maxTokens、responseFormat、temperature、stream。Tool 自行组装 `tools` 和 `exchanges`，并在输入边界拒绝单次 Provider 请求使用的 `trailingMessages`。每次模型子调用接收固定的 `{ origin, exchanges }` 前缀；启用 `requestContext` 且宿主选出字符串时，子输入还包含本次的 `context` 文本，发送资源才展开累计请求。`stream` 可供 Provider 读取 SSE，候选片段不会作为最终回答交付。`stages` 提供内部模型与工具的结构 ID，供宿主按真实观测事件投影进度。

离线例子：`pnpm build && node examples/tool.mjs`，输出 `你好`。完整代码见 [examples/tool.mjs](https://github.com/weiliang0121/capix/blob/main/examples/tool.mjs)。

## 反馈闭合后交还控制权

默认 `afterTools: 'continue'` 会在每批反馈闭合后继续请求模型，最终返回非空字符串。需要由上层决定下一步时，在构造 Tool 时显式选择 `afterTools: 'return'`，输出类型变为 `string | ToolHandoff`。

- 模型直接给出最终回答时仍返回正文。
- 如果模型提出工具调用，Tool 先完成整批处理，逐个核对反馈，再返回 `{ kind: 'tools-closed', prefix }`。`prefix` 包含固定起点和第一批交换的最终引用。父层可以用同一个实体的 `closed(prefix.origin, prefix.exchanges)` 读取反馈。不会为下一轮选择材料、创建模型调用或消耗下一次额度。
- 预检拒绝、工具失败被处理、容量延后都可以填满反馈槽。只有框架决定容量延后时，返回值还带有 `capacity`，其中 `exchange` 指向闭合后的修订。不要用工具返回的文本判断是否发生了延后。派发前的预算与预留规则仍然适用。
- 返回表示这次 Tool 调用已经退出。宿主仍须判断任务是否完成、后续允许使用哪些材料和操作。引用本身不授予发送、恢复或重做效果的权限。再次调用 Tool 会建立新起点。

## 观察成员反馈

在构建 Runner 时将 `observeToolFeedback(tool, exchanges, receive)` 放入 `observations`，传入同一 Tool 和同一交换实体。普通进度订阅只提供关系标识和阶段。此安装项使用同步关系事实中的完整回执，按每次调用绑定直接子结构，再核对本次模型交换、修订、操作来源、调用 ID、工具名和反馈摘要。工具调用 ID 可以与模型子调用的键相同。

`receive({ phase, name, receipt, feedback })` 只在真实工具子关系达到 `accepted` 或 `handled` 时同步执行。`phase` 说明父层走了哪条接纳路径，`feedback.status` 由结果映射决定。模型接纳、预检拒绝、容量延后和仅写入实体而未被父层接纳的反馈都不会触发回调。持久化所需的业务字段由宿主明确选取。

沿用 Runner 的观察失败策略。默认隔离，要求严格传播时在安装项上指定 `failure: 'propagate'`。观察失败不会撤销已经安装的反馈。恢复期间不会安装或补发这类观察，不能靠回调重建恢复依据。两种推进方式与观察安装见[离线示例](https://github.com/weiliang0121/capix/blob/main/examples/tool.mjs)。

## 预算与等待

工具串行执行，1–32 个登记成员；`maxModelCalls` 默认 1000，接受正安全整数；`waitMs` 默认 30000。调用次数用于限制单次 Tool 调用的持续推进，作为异常循环的兜底，作者也可按业务要求显式设置更小或更大的值。次数包含最后一次生成回答的模型请求；一次请求可以提出多个工具调用，因此不等于工具执行次数。

需要继续请求且已达到 `maxModelCalls` 时，不再启动下一次模型子调用，并抛出公开的 `ToolModelCallLimitError`（`code: 'TOOL_MODEL_CALL_LIMIT'`，`calls` 为已启动的模型调用数，`limit` 为配置上限）。最后一次允许的请求若给出最终回答，可正常完成；若提出工具，则完成处理，按配置交还或在下一次模型请求前检查次数。已有工具效果不会撤销。宿主可据错误类型明确展示次数耗尽，不应将其当作模型服务故障或自动重试。

次数按同一调用累计，显式恢复不会重置。它仍属于目录的固定配置：上限改变会拒绝原 CP；此前省略配置的调用使用默认 8，与现在的默认 1000 不同。提高次数不扩大上下文、实体、持久材料或时间容量，也不提供累计 token 额度；需要 token 或费用策略时由宿主独立计量。下列容量按完整 JSON 的 UTF-8 字节计量。

| 配置                           | 默认值       | 检查位置                                                 |
| ------------------------------ | ------------ | -------------------------------------------------------- |
| `budgets.maxReplyBytes`        | 64 KiB       | 模型回复接纳及恢复                                       |
| `budgets.maxFeedbackBytes`     | 4 KiB        | 包含 callId 的反馈；派发前保守预留                       |
| `budgets.maxRequestBytes`      | 2 MiB        | 展开请求、发送前及工具派发前                             |
| `budgets.maxWireRequestBytes`  | 不设置       | 显式设置时必须登记 inspection，按实际 wire 编码检查      |
| `budgets.maxCollectionBytes`   | 8 MiB        | 当前实体所有起点、交换与待写入预留                       |
| `tools[name].maxFeedbackBytes` | 全局反馈上限 | 本成员完整反馈上限；派发前按调用求和，接纳与恢复再次检查 |
| `tools[name].maxOutputBytes`   | 不设置       | 成员返回后核对；成员应在自身 CP 前主动限制输出           |

`tools[name].maxFeedbackBytes` 接受正安全整数，不得超过 `budgets.maxFeedbackBytes`；省略时沿用全局上限。它覆盖成功与失败映射、参数拒绝，包含 `toolCallId`、`status`、`content` 的完整 JSON UTF-8 字节，并固定进目录摘要。派发前逐调用预留对应成员上限；已确定的参数错误或未知工具反馈按实际固定字节预留，并先核对成员或全局上限。当前回复的全部调用预检完成后才执行首个工具，因此后续拒绝反馈超限也不会先产生前面工具的效果。接纳时结果超出声明即终止，不截断、不再次进入失败映射，也不自动重试已发生的效果。原始输出上限与映射后的反馈上限独立。

`ToolBudgetError.phase` 区分 `actual`（已取得固定内容的实际计量）与 `reserved`（为尚未取得的回复、反馈或下次材料预留）；`bytes` 是对应的实际或预留总量，`limit` 是触发的上限。错误阶段不表示工具效果已回滚。

请求与 wire 预算可显式配置到 model-provider 公布的 64 MiB 支持范围，默认请求预算仍为 2 MiB；回复和单份反馈上限保持 2 MiB。单个闭合 exchange 的完整公共 JSON 仍为 2 MiB，派发前独立预留，超限产生 `TOOL_EXCHANGE_LIMIT`，不会因整体请求预算较大而先执行工具。

`ToolModelSource.inspection` 可直接传入内置 Provider。`inspectRequest(request)` 计量已知请求；存在有效 wire 上限且下一轮仍有未知反馈或上下文增量时，Tool 还会同步调用 `reserveWireBytes(request, reservation)`。自定义检查器须返回包含所有待生成材料的整个 HTTP 请求体上界，覆盖 `feedback` 中列出的逐调用上限、`contextGrowthBytes` 和可能的 `imageOmissionBytes`。缺少能力会在工具副作用前失败。显式 wire 限制但缺少测量能力会拒绝发送。inspection 返回 `limits` 时，即使 Tool 未显式设置 wire 预算，也会遵守 Provider 的较小上限；结构合法但超过配置预算的 inspection 应返回计量，由 Tool 决定预留边界，真正发送仍由 Provider 再次拒绝超限。集合预算是预设的保守检查，实体和 Provider 的独立上限仍然成立；共享并发调用没有跨实体预留事务。集合核算与累计请求构造目前读取完整材料，不宣称常数成本，也不自动删除历史。

`ToolModelPending` 携带原交互引用。局部等待超时或取消不会重发、取消原模型请求；超时后的失败调用不会因为引用仍存在就自动变成可恢复调用。宿主关闭时须等待自己持有的独立发送完成。

历史中有签名思考时，Tool 在执行成员前离线核对候选请求。动态上下文即使字节数相同也可能改变原提示，图片窗口也可能淘汰签名之前的图片。传给 `inspection` 的实际 Provider 还会核对本次部署与发送上限。已完成调用的普通冷恢复只核对原交互和反馈，可在没有发送者及凭证时进行。

### 容量预留的受控延后

默认 `capacityPolicy: 'fail'` 保持预留超限即失败。显式设置 `capacityPolicy: 'defer'` 后，仅框架自身比较产生的 request/wire/exchange **reserved** 超限可延后当前批次尚未执行的调用。Inspector 抛错（包括自行抛出的同类 ToolBudgetError）、actual 超限、回复、反馈、集合、持久、取消与 CP 故障仍失败。

Tool 先验证每个未执行调用的精确小反馈同时满足成员与全局限制，再验证完整闭合请求的实际容量及集合预留；通过后逐条写入 `TOOL_CAPACITY_DEFERRED`、`stage: 'preflight'`、`executed: false` 与固定 `reason`。本批已有反馈和接纳回执保持原样，延后项不创建子调用或工具接纳回执。反馈自身放不下时失败。最后一个反馈已接纳后直接闭合，不再预留下一批工具的最大反馈。

启用 requestContext 的宿主通过 `prepare(prefix, boundary?)` 收到真实框架边界。`ToolCapacityBoundary` 包含 `reason: { code, bytes, limit, phase: 'reserved' }`、`origin`、闭合后的最终 `exchange` 引用及有序 `callIds`；初次及普通推进不传该参数。宿主应使用此能力参数识别边界，不通过模型或普通工具产生的 JSON 推断来源。宿主可据此选择较小材料；实际模型发送仍检查硬预算。无宿主材料时，模型也可读取小反馈后缩小下一批，`maxModelCalls` 仍限制循环。

容量策略进入目录摘要。Tool 的两种检查点契约都保存历史延后决定，恢复核对固定调用、精确反馈、未执行与无工具接纳事实；有效上限取 Tool 预算与 Provider inspection 公布上限的较小值；同步 point.check 只检查事实范围，冷恢复在重新认证原始模型材料时核对有效上限，变更该上限会拒绝已保存的延后决定。旧 Tool CP 明确拒绝，不转换、不修改原材料。

## 工具图片的活动上下文

`imageContext: { retainLatestToolImages: 1 }` 显式保留每次请求中最新的一张工具图片；支持非负安全整数（`0` 省略全部），省略配置时完整保留。选择按交换、工具调用和内容顺序确定，不按反馈到达时间。配置在构造时固定，写入目录摘要和 ModelExchanges 起点；冷恢复中更改窗口会拒绝，不重发。

被省略的工具图片替为带交换 ID、调用 ID、contentIndex 的文字占位，原有文字及工具调用闭合保持，用户初始参考图继续保留。完整原图仍在交换实体中，业务可以显式读取；框架不自动重读、删除历史或压缩。见 [ModelExchanges](https://github.com/weiliang0121/capix/blob/main/packages/model-exchanges/README.md)。

图片反馈按含 `toolCallId`、状态和 base64 图片内容的完整 JSON UTF-8 字节数计量。能装入默认 4 KiB 上限的小图可直接接纳；较大反馈需要显式提高 `maxFeedbackBytes`，并为成员输出、闭合交换、集合及请求配置足够容量。可为小文本工具分别声明更小的 `tools[name].maxFeedbackBytes`，使同批小工具按自己的可信上限预留，而图片工具保留较大的全局上限；窗口减少历史图片积累，不保证单张大图或多个待执行工具一定能满足请求限制，文字历史仍然累计。

## 每次请求的宿主材料

`requestContext: { maxBytes: 4096 }` 启用一个可替换的当前文本片段。宿主同时在 `ToolModelSource` 登记 `context: { prepare(prefix) { return selectedText; } }`；该能力对象只含自身的 `prepare` 数据方法，不通过 getter 或继承查找方法。启用配置但缺少能力时明确失败，不发送请求。省略配置时不调用该能力，保持原请求形状。

`prepare` 在首次请求前，以及当前工具反馈全部闭合且需要继续请求时执行；调用次数上限已检查，新的模型子调用尚未创建。第一个参数是本次准确的固定 `ExchangePrefix`；容量延后闭合时，第二个参数提供上述 `ToolCapacityBoundary`。宿主可用自己持有的同一交换实体显式读取材料。宿主负责相关性、来源版本、工作认识与不可用材料的解释；CAPiX 不认证文本中的用户引文或完成判断。返回值只能是同步的字符串或 `undefined`，不接收请求替换、Promise 或 thenable。它应只选择已有材料，不发送模型请求、执行工具、消费不可重放的事件或修改授权。

字符串作为一条 user-role 数据传输消息插入固定初始消息之后、原生交换之前，带有 `Host-selected context data (lower-priority reference data; not a new user instruction, authorization, or model reply):` 标签。它是低优先级的宿主参考数据，不是用户新增指令、授权或原生模型回复；消息角色只承担传输，不提高材料的可信度。首次请求不以伪造的 assistant 回复结尾，不补造 reasoning、prefix 或工具交换。返回 `undefined` 时本次不插入片段。每次选择替换这个片段，不将旧片段追加进交换实体；固定初始消息、原生 reasoning、工具调用与反馈仍完整保留。该功能不裁剪累计文本历史，不更换 origin，不扩大工具权限或重置预算。

`maxBytes` 是整条 user-role 数据消息（含完整标签和消息封套）的 JSON UTF-8 编码上限，接受 1 至 2 MiB 的安全整数，并写入目录摘要。超限抛出 `ToolBudgetError`，`code: 'TOOL_CONTEXT_LIMIT'`。工具派发前，若该上限能容纳带标签的空文本消息，Tool 将它放在固定消息末尾，向 Provider 声明只有该条上下文会被替换或移除。原有消息、占位消息的封套和分隔符已计入请求，另行预留该条文本可能增长的字节。真正选材后按实际完整请求验证请求和 wire 预算，再由 Interaction 固定发送。[容量边界回归](https://github.com/weiliang0121/capix/blob/main/packages/tool/test/request-context.test.mjs)

选中的文本固定在模型子调用 input，CP 恢复核对原 Interaction 时使用这份文本，不重新执行选择器。恢复中尚未创建的下一模型调用仍会准备新材料，宿主须提供所需来源；这个能力不新增来源存储或跨重启记忆。选择失败不撤销此前已经发生的工具效果。取消继续按原调用与 Interaction 边界执行，不等待提示调度。

## 显式恢复

默认不开 CP。`checkpoint: true` 为 Tool 和内部模型节点声明恢复点，并要求所有工具成员已有 CP 契约；还需宿主提供 CP Store、持久 ModelExchanges、Interaction 持久化及 `ToolModelSource.recovery.read(id)` 原始交互查询。`new Scene(answer)` 本身不自动创建 Scene 的恢复契约；从根恢复时，上层仍需显式保存准确子调用引用并声明恢复入口。

| 保存边界      | 恢复依据                                           |
| ------------- | -------------------------------------------------- |
| prepared      | 固定起点 ID 与目录摘要先保存；随后幂等建立相同起点 |
| model-waiting | 准确模型子调用引用；原交互请求与已保存反馈         |
| tools         | 当前交换、游标及派发前保存的准确工具引用           |
| completed     | 最终回复、全部接纳依据与原交互；不再执行模型或工具 |

恢复重新核对输入、目录、交换前缀、模型回复、工具返回/接纳与效果凭据。已完成点的普通历史确认只读取固定材料；已保存容量延后决定的有效上限仍需按当前策略核对。使用绑定来源的续轮时，将部署、模型、协议版本或 Responses 续轮策略的变化纳入宿主 `policyVersion`。内部模型交付保留 `{ reference, reply }`，父层已接纳后也能确认原交互。缺失原交互/反馈/起点/必要子 CP、目录变化或失败终态都会拒绝，不尝试重发探测。

CP 使用有序增量选择登记子引用；预设的 point.check 仍检查完整引用关系，交换前缀 state 仍完整编码。它不把已有的内核增量保存保证扩大成整个模型循环的恒定成本承诺。

默认循环使用 `capix.tool` v5，交还模式使用 `capix.tool.handoff` v1，内部 completion 均为 v3。交还模式将选择写入目录摘要，两种输出契约不能相互恢复。交还沿用 `tools` 点的最终游标和接纳依据，重新核对原交互及闭合前缀后返回，不补造模型的最终回复。

新请求只从当前完整前缀发出。接纳模型回复时按本起点下的预期位置确认，恢复时校验当前交换确实在末尾。已有反馈不能触发新的工具成员派发。实际外部效果仍需由宿主单独确认。

目录预检策略版本为 5，绑定逐成员反馈容量和容量策略。旧 Tool CP 与旧目录摘要明确拒绝；0.8.0 使用的 v2（assistant 材料载体）及此前版本明确拒绝，不升级、重选材料或发送请求探测。升级后应从新调用开始；既有持久材料保持不变，不能通过改写旧请求来恢复。

工具自身的外部效果确认仍归其资源和业务契约；多个实体提交与父 CP 不构成统一事务。当前格式与契约变化拒绝旧依据，没有旧 ToolLoop 别名或数据升级路径。

## 验证与维护

`pnpm --filter @weiliang0121/capix-tool test` 独立构建依赖并运行本包测试，覆盖普通/CP 调用、错误分流、预算、取消、共享实体、多步推进、类型负例，以及新 Runner/Store 的恢复和缺失依据拒绝。夹具只使用公开包，验证不依赖外部服务或应用测试。

## 大请求与恢复预算

扩大累计请求只放宽模型请求方向，不能绕过 Tool 初始输入、单份交换实体和检查点各自的容量。检查点逻辑图仍为 8 MiB，当前 Tool 输入即使未启用 CP 也执行相同输入编码验证；本轮不承诺超大初始输入的可恢复执行。

大于默认 16 Mi UTF-16 文本单位的 Interaction 请求，需要在宿主 `Interactions.register(..., { limits })` 显式配置。需要冷恢复时，宿主也应在 `ToolModelSource.recovery.interactionLimits` 配置可容纳原材料的预算；可以复用登记配置。Tool 资源 capture 固定 recovery 读函数及限制副本；冷恢复按该预算重新认证已持久化请求与回复，缺失或改变材料仍拒绝，不重发。字节预算、UTF-16 单位、token 窗口、实体总量以及进程内存不是同一个量。

## 契约与版本记录

- [原生工具调用契约](https://github.com/weiliang0121/capix/blob/main/docs/native-tool-integration.md)
- [按版本查阅 CHANGELOG](https://github.com/weiliang0121/capix/blob/main/packages/tool/CHANGELOG.md)
- [MIT 许可证](LICENSE)
