import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ModelExchanges, ModelExchangeResource, feedbackDigest } from '@weiliang0121/capix-model-exchanges';
import { Resource } from '@weiliang0121/capix-resources';
import { Scene, Resources, Runner } from '@weiliang0121/capix-runtime';
import { Tool, ToolModelResource, observeToolFeedback } from '@weiliang0121/capix-tool';
import { call, contract, final, host, input, member, reply, result } from './fixture.mjs';

const lookup = () => member('lookup', ({ key }) => ({ text: key }));
const oneCall = () => [call('model:0', 'lookup', { key: 'one' })];

function setup(t, calls, receive, { tools = { lookup: lookup() }, exchanges = new ModelExchanges(), strict = false, scene = (tool) => new Scene(tool) } = {}) {
  const model = host((request) => (request.exchanges.length ? final : reply('batch', calls(request))));
  t.after(async () => {
    await model.interactions.settled();
    model.interactions.close();
  });
  const tool = new Tool({ policyVersion: 'observed.v1', tools });
  const resources = new Resources().register(new Resource(exchanges), ModelExchangeResource).register(new Resource({ exchanges, channel: model.interactions.bind(contract) }), ToolModelResource);
  const observation = observeToolFeedback(tool, exchanges, receive);
  const runner = new Runner(scene(tool), resources, { observations: [strict ? { ...observation, failure: 'propagate' } : observation] }).build();
  return { runner, exchanges, model };
}

test('accepted and handled feedback follows each member receipt across overlapping Tool calls with identical keys', async (t) => {
  const events = [];
  const failed = member('failed', ({ key }) => {
    throw new Error(key);
  });
  failed.result.failed = (error) => result(error.message);
  const { runner, exchanges } = setup(
    t,
    (request) => {
      const key = request.messages[0].content;
      return [call('unknown', 'absent', {}), call('model:0', 'lookup', { key }), call('failed', 'failed', { key })];
    },
    (event) => {
      events.push(event);
    },
    {
      tools: { lookup: lookup(), failed },
      scene(tool) {
        const scene = new Scene().add({ tool });
        scene.run = (work) => Promise.all(work.input.map((value) => work.children.create(tool, value).invoke()));
        return scene;
      },
    },
  );
  assert.deepEqual(await runner.run(['left', 'right'].map((content) => ({ request: { messages: [{ role: 'user', content }] } }))), ['finished', 'finished']);
  assert.equal(events.length, 4);
  const state = exchanges.snapshot();
  assert.equal(state.origins.length, 2);
  for (const origin of state.origins) {
    const key = origin.request.messages[0].content;
    const entry = state.entries.find((item) => item.origin === origin.id && item.receptions.length);
    assert.deepEqual(
      entry.feedback.map((feedback) => feedback.toolCallId),
      ['unknown', 'model:0', 'failed'],
    );
    const observed = events.filter((event) => event.receipt.reference.id === entry.id);
    assert.deepEqual(
      observed.map(({ phase, name }) => [phase, name]),
      [
        ['accepted', 'lookup'],
        ['handled', 'failed'],
      ],
    );
    for (const [index, event] of observed.entries()) {
      const feedback = entry.feedback[index + 1];
      assert.ok(Object.isFrozen(event));
      assert.deepEqual(event.feedback, { toolCallId: entry.receptions[index].callId, ...result(key) });
      assert.deepEqual(event.feedback, feedback);
      assert.deepEqual(event.receipt, {
        reference: { collection: state.id, id: entry.id, revision: index + 2 },
        operation: entry.receptions[index].operation,
        feedbackDigest: feedbackDigest(feedback),
      });
    }
  }
});

test('installed feedback whose publication throws produces no accepted observation', async (t) => {
  const events = [];
  const failure = new Error('feedback publication failed');
  const exchanges = new ModelExchanges({
    observation: {
      publish(event) {
        if (event.kind === 'feedback') throw failure;
      },
    },
  });
  const { runner, model } = setup(
    t,
    oneCall,
    (event) => {
      events.push(event);
    },
    { exchanges },
  );
  await assert.rejects(runner.run(input), (error) => error === failure);
  assert.deepEqual(exchanges.values()[0].feedback, [{ toolCallId: 'model:0', ...result('one') }]);
  assert.deepEqual(events, []);
  assert.equal(model.sent.length, 1);
});

for (const strict of [false, true]) {
  test(`feedback observer failure follows Runner policy (strict=${strict})`, async (t) => {
    let observed = 0;
    const { runner, exchanges, model } = setup(
      t,
      oneCall,
      () => {
        observed++;
        throw new Error('observer failed');
      },
      { strict },
    );
    if (strict) await assert.rejects(runner.run(input));
    else assert.equal(await runner.run(input), 'finished');
    assert.equal(observed, 1);
    assert.deepEqual(exchanges.values()[0].feedback, [{ toolCallId: 'model:0', ...result('one') }]);
    assert.equal(model.sent.length, strict ? 1 : 2);
  });
}
