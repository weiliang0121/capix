import assert from 'node:assert/strict';
import { MemoryCheckpointStore } from '@weiliang0121/capix-checkpoint';
import { Resource, ResourceOffer } from '@weiliang0121/capix-resources';
import { Scene, Node, Resources, Runner, checkpointPoint, childReference, checkCheckpointDeclaration, inspectCheckpointChild } from '@weiliang0121/capix-runtime';

// 宿主在运行前保存的委托与预期答复。
const request = { id: 'edit-7', expectedVersion: 3, text: '新的标题' };
const expectedReply = 'edit-7 已保存为版本 4';
const codec = { encode: (value) => value, decode: (value) => value };
const contract = (key, point) => ({ key, version: 1, input: codec, output: codec, points: [point] });

const writer = new ResourceOffer({
  methods: {
    write(document, edit) {
      assert.equal(document.version, edit.expectedVersion);
      assert.equal(document.receipts.has(edit.id), false);
      document.text = edit.text;
      document.version++;
      const receipt = { edit, version: document.version };
      document.receipts.set(edit.id, receipt);
      return receipt;
    },
  },
});
const reader = new ResourceOffer({ methods: { find: (document, id) => document.receipts.get(id) } });
function checkReceipt(receipt, edit) {
  assert.deepEqual(receipt?.edit, edit);
  assert.equal(receipt.version, edit.expectedVersion + 1);
}

function declare(counts) {
  const saved = checkpointPoint()({
    name: 'receipt',
    state: codec,
    references: {},
    check: (id, facts) => assert.equal(id, facts.input.id),
    resume: {
      deps: { receipts: reader.request() },
      async run(work, id) {
        counts.childResumes++;
        const receipt = await work.resources.receipts.find(id);
        checkReceipt(receipt, work.input);
        return receipt;
      },
    },
  });
  const write = new Node({
    checkpoint: contract('write-document', saved),
    deps: { document: writer.request() },
    async run(work) {
      counts.childRuns++;
      const receipt = await work.resources.document.write(work.input);
      work.checkpoint({ point: saved, state: work.input.id });
      return receipt;
    },
  });
  function accept(call) {
    return call.accept((receipt) => {
      counts.accepts++;
      return `${receipt.edit.id} 已保存为版本 ${receipt.version}`;
    });
  }
  const editing = checkpointPoint()({
    name: 'editing',
    state: codec,
    references: { write: childReference(write) },
    check(_state, facts) {
      assert.deepEqual(facts.references.write.input, facts.input);
      assert.equal(facts.references.write.key, facts.input.id);
    },
    resume: {
      uses: [write],
      async run(work, _state, refs) {
        const call = work.children.resume(refs.write);
        await call.run();
        return accept(call);
      },
    },
  });
  const scene = new Scene({
    checkpoint: contract('edit-document', editing),
    async run(work) {
      const call = work.children.create(write, work.input, { key: work.input.id });
      const save = () => work.checkpoint({ point: editing, state: null, refs: { write: call.ref } });
      save();
      await call.run();
      save();
      return accept(call);
    },
  }).add(write);
  return { scene, write };
}

// 每个窗口单独执行一次原始写入。模拟中断后，原 Runner 的收尾也无法继续向 Store 写入。
async function interruptAt(window) {
  const document = { text: '标题', version: 3, receipts: new Map() };
  const resource = new Resource(document);
  const resources = new Resources().register(resource, writer).register(resource, reader);
  const store = new MemoryCheckpointStore();
  let interrupted = false;
  function online() {
    if (interrupted) throw new Error('模拟存储中断');
  }
  const connection = {
    read: (id) => store.read(id),
    save(commit, revision) {
      const isChild = commit.frame.owner.kind === 'node';
      if (window === 'missing' && isChild) interrupted = true;
      online();
      const receipt = store.save(commit, revision);
      const { image } = store.read(receipt.contextId);
      if ((window === 'waiting' && isChild) || (window === 'returned' && image.frame.children[0]?.state.kind === 'returned')) interrupted = true;
      online();
      return receipt;
    },
    finish(id, revision, delivery) {
      online();
      return store.finish(id, revision, delivery);
    },
  };
  const counts = { childRuns: 0, childResumes: 0, accepts: 0 };
  const runner = new Runner(declare(counts).scene, resources, { checkpoints: { store: connection } }).build();
  let owner;
  runner.observation.subscribe({
    receive(event) {
      if (event.source === 'entry' && event.fact.kind === 'attached') owner = event.fact.identity;
    },
  });
  if (window === 'delivered') assert.equal(await runner.run(request), expectedReply);
  else {
    await assert.rejects(runner.run(request));
    assert.equal(interrupted, true);
  }
  assert.deepEqual(counts, { childRuns: 1, childResumes: 0, accepts: window === 'delivered' ? 1 : 0 });
  checkReceipt(document.receipts.get(request.id), request);
  return { document, resources, store, owner, messages: new Map() };
}

// 接管方仅检查业务选择的 write 关系。父已有返回时，直接使用父记录。
async function recover(host, definition) {
  const { store, owner, document, messages } = host;
  const { scene, write } = definition;
  const head = store.read(owner.contextId);
  checkCheckpointDeclaration(scene, head.image, owner);
  assert.deepEqual(head.image.frame.input, request);
  if (head.delivery) {
    assert.equal(head.delivery.status, 'succeeded');
    assert.equal(head.delivery.output, expectedReply);
    if (messages.has(owner.contextId)) {
      assert.equal(messages.get(owner.contextId), expectedReply);
      return 'already-published';
    }
    messages.set(owner.contextId, head.delivery.output);
    return 'published';
  }

  const ref = head.image.references.write;
  let result = inspectCheckpointChild(head.image, ref);
  if (result.kind === 'missing') result = inspectCheckpointChild(head.image, ref, store.read(ref.contextId));
  if (result.kind === 'missing') return 'missing';
  if (result.kind === 'continuation') {
    checkCheckpointDeclaration(write, result.image, result.child.identity);
    checkReceipt(document.receipts.get(request.id), request);
  } else {
    assert.equal(result.kind, 'returned');
    assert.equal(result.child.state.reception.kind, 'pending');
    checkReceipt(result.child.state.output, request);
  }

  const runner = new Runner(scene, host.resources, { checkpoints: { store } }).build();
  assert.equal(await runner.resume(owner.contextId), expectedReply);
  return result.kind;
}

for (const window of ['returned', 'waiting', 'missing', 'delivered']) {
  const host = await interruptAt(window);
  const counts = { childRuns: 0, childResumes: 0, accepts: 0 };
  const definition = declare(counts);
  const before = host.store.read(host.owner.contextId);
  const version = host.document.version;
  const outcome = await recover(host, definition);
  if (window === 'delivered') {
    assert.equal(outcome, 'published');
    assert.equal(await recover(host, definition), 'already-published');
    assert.deepEqual([...host.messages.values()], [expectedReply]);
  } else if (window === 'missing') {
    assert.equal(outcome, 'missing');
    assert.equal(host.store.read(before.image.references.write.contextId), undefined);
    assert.deepEqual(host.store.read(host.owner.contextId), before);
  } else {
    assert.equal(outcome, window === 'waiting' ? 'continuation' : 'returned');
    assert.equal(host.store.read(host.owner.contextId).delivery.status, 'succeeded');
  }
  assert.deepEqual(counts, { childRuns: 0, childResumes: Number(window === 'waiting'), accepts: Number(window === 'returned' || window === 'waiting') });
  const writes = host.document.version - version;
  assert.equal(writes, 0);
  assert.equal(host.document.text, request.text);
  assert.equal(host.document.receipts.size, 1);
  console.log(`${window}: ${outcome}, 新增写入 ${writes}，接纳 ${counts.accepts}，发布 ${host.messages.size}`);
}
