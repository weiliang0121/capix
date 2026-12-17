---
'@weiliang0121/capix-model-provider': patch
---

四种 HTTP 适配器将 `fetch` 返回 Promise 前的同步抛错归为脱敏的 `REQUEST`，立即停止重试。无效的 API key 请求头和不可用的 `fetch` 在构造时报告 `CONFIGURATION`。取消仍保留原原因。自定义传输需要重试时应按 Fetch 契约返回拒绝的 Promise。运行时依赖不变。
