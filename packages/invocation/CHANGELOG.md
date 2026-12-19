# @weiliang0121/capix-invocation

## 0.9.0

### Minor Changes

- 0d4439d: 新增 `inspectCheckpointChild(parentImage, ref, childHead?)`，按准确引用只读核对父子记录。可区分父层已返回、开放候选、已有交付、缺失、不匹配、无效、失败和取消。判定复用正式子恢复逻辑，不启动调用，也不改变 Frame v6 或 Store。
- 0833b7a: 新增只读检查点声明核验。Runtime 的 `checkCheckpointDeclaration` 与正式恢复共用固定声明、输入、引用、接纳和同步作者检查，Invocation 提供底层 `checkCheckpointWork`。失败可按 `CheckpointDeclarationError.stage` 区分。核验不会启动运行、授予续接资格或替代最新记录复核。

## 0.8.1

### Patch Changes

- 7db940e: 子调用关系事件的 `change` 在分发前固定，前置观察器无法改写后续观察器看到的接纳阶段或替换接纳输出。原始错误引用保持不变。

## 0.8.0

### Minor Changes

- e5adad3: 直接子调用的结果接纳回调取得当次有效的来源凭据，可跨异步等待传给需要父子来源的资源。Node 条件下保留异步接纳上下文。默认条件下，查询父子接纳来源须显式传入回调签发的凭据。

### Patch Changes

- e5adad3: Clock 使用宿主提供的单调时钟 `performance.now()` 计量经过时间。
- e5adad3: 压缩类名后，`InvocationCancelled`、`InvocationStopped`、`DeclaredException` 的 `name` 仍保留原有错误名。应用自定义的派生错误沿用自身类名。
- Updated dependencies [e5adad3]
  - @weiliang0121/capix-platform@0.1.0
  - @weiliang0121/capix-contracts@0.8.0
  - @weiliang0121/capix-checkpoint@0.7.2
  - @weiliang0121/capix-diagnostics@0.7.2
  - @weiliang0121/capix-resources@0.8.0
  - @weiliang0121/capix-changes@0.7.2

## 0.7.1

### Patch Changes

- cdca1c9: 更新包 README 中的安装命令、公开入口与用法说明，并在 npm 包中附带该包的 CHANGELOG.md，供离线查阅版本变化。
- Updated dependencies [cdca1c9]
  - @weiliang0121/capix-changes@0.7.1
  - @weiliang0121/capix-checkpoint@0.7.1
  - @weiliang0121/capix-contracts@0.7.1
  - @weiliang0121/capix-diagnostics@0.7.1
  - @weiliang0121/capix-resources@0.7.1

## 0.7.0

### Patch Changes

- @weiliang0121/capix-changes@0.7.0
  - @weiliang0121/capix-checkpoint@0.7.0
  - @weiliang0121/capix-contracts@0.7.0
  - @weiliang0121/capix-diagnostics@0.7.0
  - @weiliang0121/capix-resources@0.7.0

## 0.6.0

### Patch Changes

- @weiliang0121/capix-changes@0.6.0
  - @weiliang0121/capix-checkpoint@0.6.0
  - @weiliang0121/capix-contracts@0.6.0
  - @weiliang0121/capix-diagnostics@0.6.0
  - @weiliang0121/capix-resources@0.6.0

## 0.5.0

### Patch Changes

- @weiliang0121/capix-changes@0.5.0
  - @weiliang0121/capix-checkpoint@0.5.0
  - @weiliang0121/capix-contracts@0.5.0
  - @weiliang0121/capix-diagnostics@0.5.0
  - @weiliang0121/capix-resources@0.5.0

## 0.4.0

### Patch Changes

- @weiliang0121/capix-changes@0.4.0
  - @weiliang0121/capix-checkpoint@0.4.0
  - @weiliang0121/capix-contracts@0.4.0
  - @weiliang0121/capix-diagnostics@0.4.0
  - @weiliang0121/capix-resources@0.4.0

## 0.3.0

### Patch Changes

- @weiliang0121/capix-changes@0.3.0
  - @weiliang0121/capix-checkpoint@0.3.0
  - @weiliang0121/capix-contracts@0.3.0
  - @weiliang0121/capix-diagnostics@0.3.0
  - @weiliang0121/capix-resources@0.3.0

## 0.2.0

### Minor Changes

- 972d478: Move Message, transcript locators/snapshots/events to transcript; shared InvocationRelationIdentity to contracts; invocation events and stage vocabulary to invocation/events; record data, archive validation and output helpers to records/data. The two data subpaths do not load their Node-specific mechanism or entity implementations. Remove protocol dependencies from domain and runtime packages.

  Narrow protocol to the root TranscriptWireMessage/Snapshot/Event, TranscriptFrame/Update and acceptTranscriptUpdate exports. Remove content, invocation, recording, conversation and observer subpaths. Conversation/Observer business DTOs and endpoint admission now belong to the independent Lab workspace; consumers must update their imports and service-specific contracts explicitly. No old-data migration or compatibility reexports are included.

  Single-frame Transcript admission validates and fixes JSON-compatible values without claiming stream continuity, connection ownership or recovery authority. Domain exports, wire admission, isolated package consumption and framework record invariants are independently tested in CAPiX.

  Accept gaps in resource record sequence numbers because domain facts share the same call-local sequence and are projected separately. Snapshot validation and record-book restoration still require strict order, valid identities, binding phases and operation pairs.

- 8c25149: Replace transcript/memory observation ports with typed, operation-scoped domain facts. FactType owns a fixed body and matches by exact producer identity. ResourceOperation.facts supplies a synchronous publisher that closes before result reception; new domain entities need no Invocation or checkpoint activity union changes.

  InvocationOrigin now belongs to contracts; consumers must use that public package rather than the removed protocol export. Resources and changes no longer depend on protocol. The default record adapter preserves content records; RecordingOptions.fact allows explicit business projections. Runner exposes source: fact and checkpoint kind: fact metadata in place of the two content-specific checkpoint summaries. Frame v6 and recovery promises are unchanged.

  Reject publication after reentrant access closure and reject widening typed publishers. Existing low-level transcriptObservation/memoryObservation and observer transcript/memory methods must migrate to the new fact interface; there is no legacy alias.

### Patch Changes

- Updated dependencies [972d478]
- Updated dependencies [8c25149]
  - @weiliang0121/capix-contracts@0.2.0
  - @weiliang0121/capix-changes@0.2.0
  - @weiliang0121/capix-resources@0.2.0
  - @weiliang0121/capix-checkpoint@0.2.0
  - @weiliang0121/capix-diagnostics@0.2.0
