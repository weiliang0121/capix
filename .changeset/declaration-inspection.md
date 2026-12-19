---
'@weiliang0121/capix-invocation': minor
'@weiliang0121/capix-runtime': minor
---

新增只读检查点声明核验。Runtime 的 `checkCheckpointDeclaration` 与正式恢复共用固定声明、输入、引用、接纳和同步作者检查，Invocation 提供底层 `checkCheckpointWork`。失败可按 `CheckpointDeclarationError.stage` 区分。核验不会启动运行、授予续接资格或替代最新记录复核。
