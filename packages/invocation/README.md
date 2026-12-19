# @weiliang0121/capix-invocation

Invocation 管理一次调用的资源窗口、子调用关系、接纳、检查点活动与最终交付。

同步观察器共享已固定的关系标识和 `change` 对象。前置观察器无法替换后续观察器收到的阶段或接纳值。框架保留原始错误引用，这项保护不递归冻结错误和外部能力。

## 安装与入口

包使用 ESM，附带 TypeScript 类型声明。完整回归在 Node.js 22.23.2 上运行，支持范围为 Node.js `>=22.23.2`。其他 JavaScript 宿主按使用的入口配置所需能力。[宿主能力与验证范围](https://github.com/weiliang0121/capix/blob/main/docs/host-platforms.md)

```sh
npm install @weiliang0121/capix-invocation
```

- `@weiliang0121/capix-invocation` 提供 `Invocation`、CallableContext、活动窗口及调用事件类型。
- `@weiliang0121/capix-invocation/events` 提供 `InvocationEvent` 纯数据类型以及阶段、动作和关系状态词汇，可独立于活调用实现和 Node API 使用。

Node 条件入口通过共享的异步上下文，在并发和嵌套接纳中识别当前直接子调用。所有宿主都可从子结果回调的第二个参数取得本次接纳的临时凭据，将其显式传给固定实体操作。默认条件入口在未传凭据时拒绝查询接纳身份。具体调用及凭据有效期见[返回、接纳与实体落实](https://github.com/weiliang0121/capix/blob/main/docs/runtime-boundaries.md#返回接纳与实体落实)。

## 用法

已持有绑定的 `InvocationCheckpointWork` 时，可通过 `checkCheckpointWork(work, kind, image, expectedOwner)` 只读核对单份镜像。常规宿主使用 Runtime 的 [`checkCheckpointDeclaration`](https://github.com/weiliang0121/capix/blob/main/docs/checkpoints.md#接管前核对声明) 从受信结构取得绑定和种类。

根入口的 [`inspectCheckpointChild`](https://github.com/weiliang0121/capix/blob/main/docs/checkpoints.md#接管前核对子调用) 按父镜像、准确引用和可选子记录区分原返回、开放候选、成功交付与阻断原因。只读检查不会启动子调用。

[调用退出示例](https://github.com/weiliang0121/capix/blob/main/examples/invocation-exit.mjs) 组合 CallableContext、Invocation 与检查点存储，验证迟到的资源结果、关闭故障和最终交付。在仓库根目录构建后运行 `node examples/invocation-exit.mjs`。

## 契约与版本记录

- [调用退出与最终交付契约](https://github.com/weiliang0121/capix/blob/main/docs/invocation-exit-contract.md)
- [按版本查阅 CHANGELOG](https://github.com/weiliang0121/capix/blob/main/packages/invocation/CHANGELOG.md)
- [MIT 许可证](LICENSE)
