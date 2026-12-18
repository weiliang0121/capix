---
'@weiliang0121/capix-tool': minor
---

新增 `@weiliang0121/capix-tool/calls` 入口，包根也导出同一套 `prepareToolCalls` 与反馈字节检查。自定义结构可以只用工具描述和输入 Schema 生成固定目录、匹配原生调用并取得受控的预检错误反馈，无需构造 Tool 或占用成员节点。

完整 Tool 预设直接复用这套声明与校验逻辑，保留原有成员选择、目录摘要和检查点契约。已有调用无需迁移。独立目录不包含预设的执行与恢复依据。
