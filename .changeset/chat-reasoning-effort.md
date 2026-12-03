---
'@weiliang0121/capix-model-provider': minor
---

Chat Completions 新增可选的构造参数 `reasoningEffort`。端点支持时，显式选择强度可随请求发送 `reasoning_effort`；关闭思考时省略该字段。检查、发送预算、预留和重试使用同一份原生编码。现有调用无需迁移，运行时依赖不变。
