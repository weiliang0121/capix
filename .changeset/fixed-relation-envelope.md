---
'@weiliang0121/capix-invocation': patch
---

子调用关系事件的 `change` 在分发前固定，前置观察器无法改写后续观察器看到的接纳阶段或替换接纳输出。原始错误引用保持不变。
