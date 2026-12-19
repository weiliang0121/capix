import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkpointReference } from '@weiliang0121/capix-checkpoint';
import { inspectCheckpointChild } from '@weiliang0121/capix-invocation';

const progress = { round: 1, phase: 'execute', currentInput: 'refined' };
const returned = (reception) => ({ kind: 'returned', output: 'second result', progress, reception });

function fixture() {
  const input = { items: [{ amount: -0 }] };
  const contract = { key: 'write', version: 1 };
  const first = { identity: { contextId: 'first', parentContextId: 'parent', kind: 'node' }, contract, target: { position: 0 }, round: 1, order: 0, input, state: { kind: 'waiting' } };
  const second = { ...first, identity: { ...first.identity, contextId: 'second' }, order: 1, state: returned({ kind: 'pending' }) };
  const ref = checkpointReference(first);
  const other = checkpointReference(second);
  const parent = {
    id: 'parent-save',
    formatVersion: 6,
    contract: { key: 'parent', version: 1 },
    point: 'waiting',
    frame: { owner: { contextId: 'parent', kind: 'scene' }, round: 1, phase: 'execute', input: null, currentInput: null, nextChildOrder: 2, children: [first, second] },
    references: { selected: [other, ref] },
    state: null,
  };
  const image = { id: 'first-save', formatVersion: 6, contract, point: 'unverified', frame: { owner: first.identity, round: 1, phase: 'execute', input, currentInput: 'refined', nextChildOrder: 0, children: [] }, references: {}, state: null };
  const head = { revision: 1, image: structuredClone(image) };
  return { parent, first, second, ref, other, head };
}

test('two calls to the same member finish out of order, preserving the original parent facts', () => {
  const { parent, first, second, head } = fixture();
  const [earlierReturn, laterReturn] = parent.references.selected;
  assert.deepEqual(inspectCheckpointChild(parent, earlierReturn), { kind: 'returned', child: second });
  const delivery = { status: 'succeeded', output: { text: 'first result' }, progress };
  const result = inspectCheckpointChild(parent, laterReturn, { ...head, revision: 2, delivery });
  assert.deepEqual(result, { kind: 'delivery', child: first, delivery });
  assert.equal(result.child.state.kind, 'waiting');
  assert.ok(Object.isFrozen(result) && Object.isFrozen(result.child.state) && Object.isFrozen(result.delivery.output));
  delivery.output.text = 'changed';
  first.state.kind = 'changed';
  assert.equal(result.delivery.output.text, 'first result');
  assert.equal(result.child.state.kind, 'waiting');
});

test('validate the complete parent before resolving the exact reference, without invoking accessors', () => {
  const { parent, second, ref, head } = fixture();
  for (const changed of [{ parentContextId: 'elsewhere' }, { contextId: 'second' }, { parentRound: 2 }, { order: 1 }, { target: { position: 1 } }, { key: 'guess' }]) {
    assert.equal(inspectCheckpointChild(parent, { ...ref, ...changed }, head).kind, 'invalid-reference');
  }
  let reads = 0;
  const accessor = {
    ...ref,
    get order() {
      reads++;
      return 0;
    },
  };
  assert.equal(inspectCheckpointChild(parent, accessor, head).kind, 'invalid-reference');
  assert.equal(inspectCheckpointChild({ ...parent, formatVersion: 5 }, ref, head).kind, 'invalid-parent');
  second.identity.parentContextId = 'elsewhere';
  assert.equal(inspectCheckpointChild(parent, ref, head).kind, 'invalid-parent');
  assert.equal(inspectCheckpointChild(parent, accessor, head).kind, 'invalid-parent');
  assert.equal(reads, 0);
});

test('a waiting relation distinguishes missing evidence, invalid heads, terminal outcomes and open candidates', () => {
  const { parent, ref, first, head } = fixture();
  assert.deepEqual(inspectCheckpointChild(parent, ref), { kind: 'missing', child: first });
  for (const invalid of [null, { ...head, revision: 0 }, { ...head, image: { ...head.image, formatVersion: 5 } }, { ...head, delivery: { status: 'succeeded' } }]) {
    assert.deepEqual(inspectCheckpointChild(parent, ref, invalid), { kind: 'invalid-head', child: first });
  }
  for (const status of ['failed', 'cancelled']) {
    assert.deepEqual(inspectCheckpointChild(parent, ref, { ...head, delivery: { status } }), { kind: status, child: first });
  }
  const result = inspectCheckpointChild(parent, ref, head);
  assert.deepEqual(result, { kind: 'continuation', child: first, image: head.image });
  assert.ok(Object.isFrozen(result.image.frame.input.items));
});

test('match owner, original encoded input including signed zero, and contract before trusting a delivery', () => {
  const { parent, ref, head } = fixture();
  const { image } = head;
  const { owner } = image.frame;
  const changedFrame = (change) => ({ ...image, frame: { ...image.frame, ...change } });
  for (const changed of [changedFrame({ owner: { ...owner, parentContextId: 'foreign' } }), changedFrame({ owner: { ...owner, contextId: 'second' } }), changedFrame({ owner: { ...owner, kind: 'group' } }), changedFrame({ input: { items: [{ amount: 0 }] } }), changedFrame({ input: image.frame.currentInput }), { ...image, contract: { ...image.contract, version: 2 } }, { ...image, contract: { ...image.contract, key: 'read' } }]) {
    assert.equal(inspectCheckpointChild(parent, ref, { ...head, image: changed, delivery: { status: 'succeeded', output: null, progress } }).kind, 'mismatch');
  }
});

test('parent returns, handled failures and historical failures never consult or revive a child head', () => {
  const { parent, second, other } = fixture();
  let reads = 0;
  const unused = new Proxy(
    {},
    {
      getPrototypeOf() {
        reads++;
        return null;
      },
    },
  );
  for (const reception of [{ kind: 'pending' }, { kind: 'receiving' }, { kind: 'accepted', output: 'accepted result' }]) {
    second.state = returned(reception);
    assert.deepEqual(inspectCheckpointChild(parent, other, unused), { kind: 'returned', child: second });
  }
  const error = { code: 'FAILED', message: 'declined' };
  const failure = { kind: 'exception', contextId: 'second', phase: 'execute', contract: 'declined' };
  second.state = { kind: 'failed', error, failure, progress, reception: { kind: 'handled', output: 'fallback' } };
  assert.deepEqual(inspectCheckpointChild(parent, other, unused), { kind: 'failed', child: second });
  delete second.state.reception;
  parent.frame.round = 2;
  parent.frame.continuation = { fromRound: 1, stage: 'handling', reason: 'declined', origin: { kind: 'child-return', child: other } };
  assert.deepEqual(inspectCheckpointChild(parent, other, unused), { kind: 'failed', child: second });
  second.state = returned({ kind: 'failed', error, failure: { ...failure, contextId: 'parent', phase: 'receive' } });
  parent.frame.continuation.origin.kind = 'child-reception';
  assert.deepEqual(inspectCheckpointChild(parent, other, unused), { kind: 'reception-failed', child: second });
  assert.equal(reads, 0);
});
