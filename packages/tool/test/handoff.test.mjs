import { Tool } from '@weiliang0121/capix-tool';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ModelExchanges } from '@weiliang0121/capix-model-exchanges';
import { Node, checkpointPoint } from '@weiliang0121/capix-runtime';
import { z } from 'zod';
import { assembly, call, codec, final, host, input, journal, member, reply, result } from './fixture.mjs';

const batch = reply('batch', [call('a', 'lookup', { key: 'one' }), call('b', 'lookup', {}), call('c', 'compare', { key: 'two' })]);

function configuration(checkpoint, events) {
  const lookup = member(
    'lookup',
    ({ key }) => {
      events.push(key);
      return { text: 'found' };
    },
    checkpoint,
  );
  lookup.result.succeeded = ({ text }) => {
    events.push('accepted');
    return result(text);
  };
  const compare = member(
    'compare',
    ({ key }) => {
      events.push(key);
      throw new Error('unavailable');
    },
    checkpoint,
  );
  compare.result.failed = () => {
    events.push('handled');
    return { status: 'error', content: [{ kind: 'text', text: 'unavailable' }] };
  };
  return { policyVersion: 'handoff.v1', tools: { lookup, compare }, checkpoint, afterTools: 'return', maxModelCalls: 1, requestContext: { maxBytes: 512 } };
}

function context(events) {
  return {
    prepare(prefix) {
      events.push(`prepare:${prefix.exchanges.length}`);
      return 'fixed context';
    },
  };
}

async function close(model) {
  await model.interactions.settled();
  model.interactions.close();
}

for (const checkpoint of [false, true])
  test(`afterTools returns only after all feedback closes, even on the last allowed model call (checkpoint=${checkpoint})`, async () => {
    const events = [];
    const model = host(() => batch);
    const saves = journal();
    const options = configuration(checkpoint, events);
    const fixture = assembly(options, model, { store: saves.store, context: context(events) });
    options.afterTools = 'continue';
    try {
      const output = await fixture.runner.run(input);
      const {
        id: collection,
        origins: [origin],
        entries: [entry],
      } = fixture.entity.snapshot();
      assert.deepEqual(output, { kind: 'tools-closed', prefix: { origin: { collection, id: origin.id, digest: origin.digest }, exchanges: [{ collection, id: entry.id, revision: 3 }] } });
      assert.deepEqual(fixture.entity.closed(output.prefix.origin, output.prefix.exchanges), [entry]);
      assert.deepEqual(
        entry.feedback.map(({ toolCallId, status }) => [toolCallId, status]),
        [
          ['a', 'ok'],
          ['b', 'error'],
          ['c', 'error'],
        ],
      );
      assert.match(entry.feedback[1].content[0].text, /INVALID_ARGUMENTS/);
      assert.deepEqual(
        entry.receptions.map(({ callId }) => callId),
        ['a', 'c'],
      );
      assert.deepEqual(events, ['prepare:0', 'one', 'accepted', 'two', 'handled']);
      assert.equal(model.sent.length, 1);
    } finally {
      await close(model);
    }
  });

test('a final reply remains text and explicit continue still requests an answer after feedback', async () => {
  for (const afterTools of ['return', 'continue']) {
    const model = host((request) => (afterTools === 'return' || request.exchanges.length ? final : batch));
    const events = [];
    const fixture = assembly({ ...configuration(false, events), afterTools, maxModelCalls: 2 }, model, { context: context(events) });
    try {
      assert.equal(await fixture.runner.run(input), 'finished');
      assert.equal(model.sent.length, afterTools === 'return' ? 1 : 2);
    } finally {
      await close(model);
    }
  }
});

test('cold handoff authenticates the last tools checkpoint without repeating preparation, execution or reception', async () => {
  const model = host(() => batch);
  const saves = journal();
  const events = [];
  const fixture = assembly({ ...configuration(true, events), maxModelCalls: 2 }, model, { store: saves.store, context: context(events) });
  const output = await fixture.runner.run(input).finally(() => close(model));
  const index = saves.saves.findLastIndex(({ commit }) => commit.contract.key === 'capix.tool.handoff');
  const { commit } = saves.saves[index];
  assert.equal(commit.point, 'tools');
  const state = commit.values.find((block) => block.id === commit.state.id).value;
  assert.equal(state.cursor, 3);
  assert.equal(state.active, null);
  assert.deepEqual(state.current, output.prefix.exchanges[0]);
  assert.equal(model.sent.length, 1);

  for (const variant of ['exact', 'continue', 'missing-interaction', 'changed-feedback', 'ahead']) {
    const snapshot = structuredClone(fixture.entity.snapshot());
    if (variant === 'changed-feedback') snapshot.entries[0].feedback[2].content[0].text = 'different';
    const entity = ModelExchanges.restore(snapshot);
    if (variant === 'ahead') entity.intake(output.prefix.origin, { ...snapshot.entries[0].operation, childContextId: 'extra-model' }, final);
    const before = structuredClone(entity.snapshot());
    const next = host(() => final, variant === 'missing-interaction' ? new Map() : structuredClone(model.states));
    const repeated = [];
    const options = { ...configuration(true, repeated), maxModelCalls: 2 };
    if (variant === 'continue') options.afterTools = 'continue';
    const restored = assembly(options, next, { entity, store: saves.replay(index + 1), context: context(repeated) });
    try {
      if (variant === 'exact') assert.deepEqual(await restored.runner.resume(saves.contextId), output);
      else await assert.rejects(restored.runner.resume(saves.contextId), undefined, variant);
      assert.deepEqual(repeated, [], variant);
      assert.deepEqual(next.sent, [], variant);
      assert.deepEqual(entity.snapshot(), before, variant);
    } finally {
      await close(next);
    }
  }
});

test('only explicit return changes the output contract and the fixed catalog', () => {
  const build = (afterTools) => new Tool({ ...configuration(true, []), afterTools });
  assert.throws(() => build('pause'), /afterTools/);
  assert.equal(build(undefined).catalog.digest, build('continue').catalog.digest);
  const returning = build('return');
  assert.notEqual(returning.catalog.digest, build('continue').catalog.digest);
  const prefix = { origin: { collection: 'c', id: 'o', digest: 'a'.repeat(64) }, exchanges: [{ collection: 'c', id: 'e', revision: 1 }] };
  const closed = { kind: 'tools-closed', prefix };
  assert.throws(() => build('continue').checkpoint.output.decode(closed));
  const reason = { code: 'TOOL_REQUEST_LIMIT', bytes: 6001, limit: 6000, phase: 'reserved' };
  const capacity = { origin: prefix.origin, exchange: prefix.exchanges[0], callIds: ['a'], reason };
  assert.throws(() => returning.checkpoint.output.decode({ ...closed, capacity }));
  const deferred = new Tool({ ...configuration(true, []), capacityPolicy: 'defer', budgets: { maxRequestBytes: 6000 } });
  const output = deferred.checkpoint.output;
  assert.deepEqual(output.decode(output.encode({ ...closed, capacity })), { ...closed, capacity });
  for (const invalid of [{ callIds: [' '] }, { reason: { ...reason, bytes: 6000 } }, { reason: { ...reason, bytes: 7000, limit: 6500 } }, { exchange: { ...capacity.exchange, revision: 2 } }]) assert.throws(() => output.decode({ ...closed, capacity: { ...capacity, ...invalid } }));
  for (const invalid of [
    { ...closed, extra: true },
    { ...closed, prefix: { ...prefix, exchanges: [] } },
    { ...closed, prefix: { ...prefix, exchanges: [{ ...prefix.exchanges[0], collection: 'other' }] } },
    { ...closed, prefix: { ...prefix, origin: { ...prefix.origin, digest: 'bad' } } },
  ])
    assert.throws(() => returning.checkpoint.output.decode(invalid));
});

for (const afterTools of ['continue', 'return'])
  test(`recovery checks the exchange position before any new effect (afterTools=${afterTools})`, async (t) => {
    // No requestContext hook should be needed to prevent a stale model send.
    const options = (events) => ({ policyVersion: 'position.v1', tools: configuration(true, events).tools, checkpoint: true, afterTools, maxModelCalls: 2 });
    const model = host((request) => (request.exchanges.length ? final : reply('first', [call('a', 'lookup', { key: 'one' })])));
    let fixture;
    let prepared;
    let waiting;
    let pending;
    let closed;
    const saves = journal((commit, count) => {
      if (commit.contract.key === 'tool.completion' && commit.point === 'completed') waiting ??= count;
      if (commit.contract.key !== fixture.tool.checkpoint.key) return;
      if (commit.point === 'prepared') prepared = count;
      if (commit.point !== 'tools' || closed) return;
      const snapshot = structuredClone(fixture.entity.snapshot());
      const state = commit.values.find((block) => block.id === commit.state.id).value;
      if (state.cursor === 0 && !state.active) pending = { count, snapshot, origin: state.origin };
      if (state.cursor === 1) closed = { count, snapshot, states: structuredClone(model.states) };
    });
    fixture = assembly(options([]), model, { store: saves.store });
    const output = await fixture.runner.run(input).finally(() => close(model));
    assert.equal(model.sent.length, afterTools === 'continue' ? 2 : 1);
    assert.ok(prepared < waiting && waiting < pending.count && pending.count < closed.count);

    for (const [variant, count] of [
      ['prepared with an existing exchange', prepared],
      ['waiting with installed member feedback', waiting],
      ['pending with a later exchange', pending.count],
      ['matching closed batch', closed.count],
    ])
      await t.test(variant, async () => {
        const entity = ModelExchanges.restore(count === pending.count ? pending.snapshot : closed.snapshot);
        if (count === pending.count) entity.intake(pending.origin, { ...pending.snapshot.entries[0].operation, childContextId: 'extra-model' }, final);
        const before = structuredClone(entity.snapshot());
        const next = host(() => final, structuredClone(closed.states));
        const repeated = [];
        const restored = assembly(options(repeated), next, { entity, store: saves.replay(count) });
        try {
          if (count === closed.count) {
            assert.deepEqual(await restored.runner.resume(saves.contextId), output);
            assert.equal(next.sent.length, afterTools === 'continue' ? 1 : 0);
          } else {
            await assert.rejects(restored.runner.resume(saves.contextId));
            assert.deepEqual(next.sent, []);
            assert.deepEqual(entity.snapshot(), before);
          }
          assert.deepEqual(repeated, []);
        } finally {
          await close(next);
        }
      });
  });

test('an active member may resume from before its effect only when its feedback is absent', async (t) => {
  for (const afterTools of ['continue', 'return']) {
    function options(effects) {
      function execute(work) {
        effects.push(work.input.key);
        return work.input.key;
      }
      const ready = checkpointPoint()({ name: 'ready', state: codec, references: {}, resume: { run: execute } });
      const node = new Node({
        checkpoint: { key: 'test.lookup', version: 1, input: codec, output: codec, points: [ready] },
        run(work) {
          work.checkpoint({ point: ready, state: null });
          return execute(work);
        },
      });
      const lookup = { node, description: 'Read an entry', input: z.strictObject({ key: z.string() }), result: { succeeded: result } };
      return { policyVersion: 'active.v1', tools: { lookup }, checkpoint: true, afterTools };
    }

    const model = host((request) => (request.exchanges.length ? final : reply('first', [call('a', 'lookup', { key: 'one' })])));
    let original;
    let ready;
    let installed;
    const saves = journal((commit, count) => {
      if (commit.contract.key === 'test.lookup' && commit.point === 'ready') ready = { count, snapshot: original.entity.snapshot(), states: structuredClone(model.states) };
      // Stop before the next model exchange so only the feedback slot differs.
      if (commit.point === 'tools' && original.entity.values()[0].feedback.length) installed ??= original.entity.snapshot();
    });
    const effects = [];
    original = assembly(options(effects), model, { store: saves.store });
    const output = await original.runner.run(input).finally(() => close(model));
    assert.deepEqual(effects, ['one']);
    assert.equal(ready.snapshot.entries[0].feedback.length, 0);
    assert.equal(installed.entries[0].feedback.length, 1);

    for (const hasFeedback of [false, true])
      await t.test(`afterTools=${afterTools}, installed=${hasFeedback}`, async () => {
        const snapshot = hasFeedback ? installed : ready.snapshot;
        const entity = ModelExchanges.restore(snapshot);
        const next = host(() => final, structuredClone(ready.states));
        const resumed = [];
        const restored = assembly(options(resumed), next, { entity, store: saves.replay(ready.count) });
        try {
          if (hasFeedback) {
            await assert.rejects(restored.runner.resume(saves.contextId), /Installed feedback precedes the saved tool return/);
            assert.deepEqual(resumed, []);
            assert.deepEqual(next.sent, []);
            assert.deepEqual(entity.snapshot(), snapshot);
          } else {
            assert.deepEqual(await restored.runner.resume(saves.contextId), output);
            assert.deepEqual(resumed, ['one']);
            assert.equal(next.sent.length, afterTools === 'continue' ? 1 : 0);
          }
        } finally {
          await close(next);
        }
      });
  }
});
