---
'@weiliang0121/capix-model-exchanges': minor
---

`ModelExchanges.intake` 和对应资源端点可通过第四个参数 `expectedIndex` 指定回复在当前起点下的位置。已有的同一次接纳只能在预期的末尾位置确认。位置冲突会在持久化和发布前拒绝。省略参数保留原有行为，依赖不变。
