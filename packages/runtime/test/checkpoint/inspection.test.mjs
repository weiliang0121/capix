import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MemoryCheckpointStore, cloneCheckpointImage } from '@weiliang0121/capix-checkpoint';
import { ResourceOffer } from '@weiliang0121/capix-resources';
import { CheckpointDeclarationError, Node, Resources, Runner, RuntimeError, Scene, checkCheckpointDeclaration, checkpointPoint, childReferences, reception } from '@weiliang0121/capix-runtime';

const codec = { encode: (value) => value, decode: (value) => value };

function definition({ check, resume = () => 'resumed', deps = {}, effects = [] } = {}) {
  const done = checkpointPoint()({ name: 'done', state: codec, references: {}, resume: { run: () => assert.fail('cannot repeat child work') } });
  const child = new Node({
    checkpoint: { key: 'inspection.child', version: 1, input: codec, output: codec, points: [done] },
    run(work) {
      effects.push('child');
      if (work.input === 'unavailable') throw new Error('unavailable');
      work.checkpoint({ point: done, state: work.input });
      return work.input;
    },
  });
  const receipt = reception(child, {
    check(value) {
      assert.equal(typeof value.text, 'string');
      return value;
    },
    encode: (value) => value.text,
    decode: (text) => ({ text }),
  });
  const point = checkpointPoint()({
    name: 'ready',
    state: codec,
    references: { items: childReferences(child) },
    check: (state, facts) => check?.(state, facts, receipt),
    resume: { deps, run: resume },
  });
  const scene = new Scene({
    checkpoint: { key: 'inspection.root', version: 1, input: codec, output: codec, points: [point], receptions: [receipt] },
    async run(work) {
      effects.push('root');
      const first = work.children.create(child, 'available', { key: 'first' });
      const second = work.children.create(child, 'unavailable', { key: 'second' });
      await first.invoke({ reception: receipt, result: { succeeded: (text) => ({ text }) } });
      await second.invoke({ reception: receipt, result: { failed: () => ({ text: 'fallback' }) } });
      work.checkpoint({ point, state: { count: 3 }, refs: { items: [second.ref, first.ref, second.ref] } });
      return 'completed';
    },
  }).add(child);
  return scene;
}

async function capture() {
  const store = new MemoryCheckpointStore();
  const save = store.save.bind(store);
  let id;
  store.save = (commit, revision) => {
    const receipt = save(commit, revision);
    if (commit.frame.owner.kind === 'scene') id = receipt.contextId;
    return receipt;
  };
  await new Runner(definition(), new Resources(), { checkpoints: { store } }).build().run({ request: 'read' });
  const root = store.read(id);
  const child = store.read(root.image.frame.children[0].identity.contextId);
  return { root, child };
}

const { root, child } = await capture();
const { image } = root;
const owner = { ...image.frame.owner };

function rejectsAt(stage, action, cause) {
  assert.throws(action, (error) => {
    assert.ok(error instanceof CheckpointDeclarationError);
    assert.ok(error instanceof RuntimeError);
    assert.equal(error.code, 'CHECKPOINT_DECLARATION_INVALID');
    assert.equal(error.stage, stage);
    if (cause) assert.equal(error.cause, cause);
    return true;
  });
}

test('inspection reads ordered occurrences and typed receptions once per query, before and after build', () => {
  const effects = [];
  const queries = [];
  const offer = new ResourceOffer({ name: 'inspection.resume', expose: () => effects.push('expose') });
  const scene = definition({
    effects,
    deps: { value: offer.request() },
    resume: () => effects.push('resume'),
    check(state, facts, receipt) {
      const items = facts.references.items;
      queries.push({ items, facts });
      assert.ok(Object.isFrozen(state));
      assert.equal(state.count, items.length);
      assert.deepEqual(facts.input, { request: 'read' });
      assert.deepEqual(
        items.map((fact) => fact.order),
        [1, 0, 1],
      );
      assert.equal(items[0], items[2]);
      assert.deepEqual(facts.children.accepted(items[1].ref, receipt), { text: 'available' });
      assert.deepEqual(facts.children.handled(items[0].ref, receipt), { text: 'fallback' });
    },
  });
  assert.equal(root.delivery.status, 'succeeded');
  const configured = scene.checkpoint;
  assert.equal(checkCheckpointDeclaration(scene, image, owner), undefined);
  assert.equal(scene.checkpoint, configured);
  assert.equal(queries.length, 1);
  assert.throws(() => queries[0].items.length);
  scene.add(new Node({ run: () => effects.push('additional member') }));
  const resources = new Resources();
  resources.capture(scene, () => effects.push('capture')).register(offer, (value) => value);
  const store = { read: () => effects.push('read'), save: () => effects.push('save'), finish: () => effects.push('finish') };
  const runner = new Runner(scene, resources, { checkpoints: { store, observation: { observe: () => effects.push('checkpoint') } } }).build();
  runner.observation.subscribe({ receive: () => effects.push('observation') });
  configured.points.length = 0;
  configured.receptions.length = 0;
  Object.defineProperty(scene.run, 'bind', { value: () => assert.fail('inspection must reuse the installed binding') });
  assert.equal(checkCheckpointDeclaration(scene, image, owner), undefined);
  assert.equal(queries.length, 2);
  assert.throws(() => queries[1].facts.children.values());
  rejectsAt('point', () => checkCheckpointDeclaration(scene, { ...image, point: 'absent' }, owner));
  assert.equal(runner.isRunning, false);
  assert.deepEqual(effects, []);
});

test('independent owner checks cover a registered child, its parent and the callable kind', () => {
  const scene = definition();
  const node = scene.members[0];
  const expected = image.frame.children[0].identity;
  assert.equal(checkCheckpointDeclaration(node, child.image, expected), undefined);
  rejectsAt('owner', () => checkCheckpointDeclaration(node, child.image, { ...expected, parentContextId: 'other' }));
  rejectsAt('owner', () => checkCheckpointDeclaration(scene, image, { ...owner, contextId: 'other' }));
  const group = { ...expected, kind: 'group' };
  rejectsAt('owner', () => checkCheckpointDeclaration(node, { ...child.image, frame: { ...child.image.frame, owner: group } }, group));
  new Runner(scene, new Resources()).build();
  assert.equal(checkCheckpointDeclaration(node, child.image, expected), undefined);
});

test('read-only inspection derives the same owner fields as live construction without invoking accessors', async () => {
  const scene = definition();
  const extra = { ...owner, extra: 1 };
  const saved = { ...image, frame: { ...image.frame, owner: extra } };
  rejectsAt('owner', () => checkCheckpointDeclaration(scene, saved, { ...extra }));
  let reads = 0;
  for (const key of ['kind', 'contextId', 'parentContextId']) {
    const accessor = Object.defineProperty({ ...owner }, key, {
      enumerable: true,
      get() {
        reads++;
        return owner[key];
      },
    });
    rejectsAt('owner', () => checkCheckpointDeclaration(scene, image, accessor));
  }
  assert.equal(reads, 0);
  const store = new MemoryCheckpointStore();
  store.save(saved, 0);
  const runner = new Runner(scene, new Resources(), { checkpoints: { store } }).build();
  await assert.rejects(runner.resume(owner.contextId), /Incompatible checkpoint continuation/);
  assert.equal(store.read(owner.contextId).delivery, undefined);
});

test('a missing or invalid declaration can still be completed after inspection', () => {
  rejectsAt('declaration', () => checkCheckpointDeclaration(new Scene({ run: () => null }), image, owner));
  const scene = definition();
  const points = scene.checkpoint.points;
  points.push(points[0]);
  rejectsAt('declaration', () => checkCheckpointDeclaration(scene, image, owner));
  points.pop();
  assert.equal(checkCheckpointDeclaration(scene, image, owner), undefined);
});

for (const [variant, stage, change] of [
  ['older format', 'image', (saved) => (saved.formatVersion = 5)],
  ['second round', 'image', (saved) => Object.assign(saved.frame, { round: 2, continuation: { fromRound: 1, stage: 'accept', reason: 'legacy' } })],
  ['misaligned reference', 'image', (saved) => (saved.references.items[0].order = 0)],
  ['another version', 'contract', (saved) => saved.contract.version++],
  ['inherited point name', 'point', (saved) => (saved.point = 'toString')],
  ['missing slot', 'references', (saved) => (saved.references = {})],
  ['wrong cardinality', 'references', (saved) => (saved.references.items = saved.references.items[0])],
  [
    'consistent wire at the wrong member position',
    'references',
    (saved) => {
      saved.frame.children[0].target.position = 1;
      saved.references.items[1].target.position = 1;
    },
  ],
  ['child contract', 'frame', (saved) => saved.frame.children[0].contract.version++],
  ['unregistered reception', 'frame', (saved) => saved.frame.children[1].state.reception.contract.position++],
  ['invalid accepted value', 'frame', (saved) => (saved.frame.children[0].state.reception.output = 42)],
  ['invalid handled value', 'frame', (saved) => (saved.frame.children[1].state.reception.output = 42)],
  ['unqueried failure diagnostic', 'frame', (saved) => (saved.frame.children[1].state.error.stack = 42)],
]) {
  test(`declaration inspection rejects ${variant} at ${stage} before the author check`, async () => {
    const saved = structuredClone(image);
    change(saved);
    if (variant === 'second round') cloneCheckpointImage(saved);
    const baseline = structuredClone(saved);
    let checks = 0;
    const scene = definition({ check: () => checks++ });
    rejectsAt(stage, () => checkCheckpointDeclaration(scene, saved, owner));
    assert.equal(checks, 0);
    assert.deepEqual(saved, baseline);
    if (stage === 'image') return;
    const store = new MemoryCheckpointStore();
    store.save(saved, 0);
    const head = store.read(owner.contextId);
    const runner = new Runner(scene, new Resources(), { checkpoints: { store } }).build();
    await assert.rejects(runner.resume(owner.contextId), (error) => !(error instanceof CheckpointDeclarationError));
    assert.equal(checks, 0);
    assert.deepEqual(store.read(owner.contextId), head);
  });
}

test('both input encodings must round trip and state decoding must precede author checks', () => {
  const scene = definition();
  scene.checkpoint.input = { ...codec, encode: ({ request }) => ({ request }) };
  for (const key of ['input', 'currentInput']) {
    const saved = structuredClone(image);
    saved.frame[key].lost = true;
    rejectsAt('input', () => checkCheckpointDeclaration(scene, saved, owner));
  }
  const fault = new Error('rejected encoding');
  const reject = () => {
    throw fault;
  };
  scene.checkpoint.input = { ...codec, decode: reject };
  rejectsAt('input', () => checkCheckpointDeclaration(scene, image, owner), fault);
  scene.checkpoint.input = codec;
  const points = scene.checkpoint.points;
  points[0] = { ...points[0], state: { ...codec, decode: reject }, check: () => assert.fail('invalid state') };
  rejectsAt('state', () => checkCheckpointDeclaration(scene, image, owner), fault);
});

test('author failures and thenables close their query window synchronously', () => {
  const fault = new Error('author refused');
  for (const result of [
    () => {
      throw fault;
    },
    async () => {},
    () => ({ then: (_resolve, reject) => reject(fault) }),
  ]) {
    const escaped = [];
    const scene = definition({
      check(_state, facts) {
        escaped.push(facts.references.items);
        return result();
      },
    });
    rejectsAt('check', () => checkCheckpointDeclaration(scene, image, owner));
    assert.equal(escaped.length, 1);
    assert.throws(() => escaped[0][0]);
  }
});

test('an unchecked business key passes inspection and cold checks, but the author can refuse execution', async () => {
  const saved = structuredClone(image);
  saved.frame.children[0].key = 'another-role';
  const seen = [];
  const refused = new Error('no permission to continue');
  const scene = definition({
    check(_state, facts) {
      seen.push(facts.references.items[1].key);
    },
    resume() {
      throw refused;
    },
  });
  const store = new MemoryCheckpointStore();
  store.save(saved, 0);
  const runner = new Runner(scene, new Resources(), { checkpoints: { store } }).build();
  checkCheckpointDeclaration(scene, saved, owner);
  assert.deepEqual(seen, ['another-role']);
  assert.equal(store.read(owner.contextId).delivery, undefined);
  await assert.rejects(runner.resume(owner.contextId), (error) => error === refused);
  assert.deepEqual(seen, ['another-role', 'another-role']);
  assert.equal(store.read(owner.contextId).delivery.status, 'failed');
});

test('a successful inspection never bypasses the live head check during installation', async () => {
  const store = new MemoryCheckpointStore();
  store.save(image, 0);
  const observation = {
    observe(fact) {
      if (fact.kind === 'checking') store.finish(owner.contextId, 1, root.delivery);
    },
  };
  let resumes = 0;
  const scene = definition({ resume: () => resumes++ });
  const runner = new Runner(scene, new Resources(), { checkpoints: { store, observation } }).build();
  checkCheckpointDeclaration(scene, image, owner);
  await assert.rejects(runner.resume(owner.contextId), /head changed before continuation/);
  const latest = store.read(owner.contextId);
  assert.deepEqual(latest.delivery, root.delivery);
  checkCheckpointDeclaration(scene, latest.image, owner);
  await assert.rejects(runner.resume(owner.contextId), /terminal/);
  assert.deepEqual(store.read(owner.contextId), latest);
  assert.equal(resumes, 0);
});
