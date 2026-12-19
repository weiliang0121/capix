---
'@weiliang0121/capix-invocation': minor
'@weiliang0121/capix-runtime': minor
---

新增 `inspectCheckpointChild(parentImage, ref, childHead?)`，按准确引用只读核对父子记录。可区分父层已返回、开放候选、已有交付、缺失、不匹配、无效、失败和取消。判定复用正式子恢复逻辑，不启动调用，也不改变 Frame v6 或 Store。
