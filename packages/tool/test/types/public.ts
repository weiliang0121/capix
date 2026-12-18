import { ModelExchanges } from '@weiliang0121/capix-model-exchanges';
import { z } from 'zod';
import type { Stable } from '@weiliang0121/capix-contracts';
import { Node, Scene, Runner, Resources } from '@weiliang0121/capix-runtime';
import { Tool, observeToolFeedback, type ToolHandoff, type ToolMember } from '@weiliang0121/capix-tool';
import { prepareToolCalls, type ToolCallSelection } from '@weiliang0121/capix-tool/calls';
import type { ToolResult } from '@weiliang0121/capix-model-provider';

const lookup = new Node<{ key: string }, { rows: { text: string }[] }>({ run: (work) => ({ rows: [{ text: work.input.key }] }) });
const inline = new Tool({
  policyVersion: 'v1',
  tools: {
    lookup: {
      node: lookup,
      description: 'Look up a key',
      input: z.strictObject({ key: z.string() }),
      result: {
        succeeded: (output) => {
          const text: string = output.rows[0]!.text;
          const stable: Stable<{ rows: { text: string }[] }> = output;
          // @ts-expect-error Stable rows cannot be modified by result mapping.
          output.rows.push({ text: 'mutated' });
          // @ts-expect-error Nested stable output is also readonly.
          output.rows[0]!.text = 'mutated';
          // @ts-expect-error Inference preserves each member's own output shape.
          const wrong: number = output.rows[0]!.text;
          void stable;
          void wrong;
          return { status: 'ok', content: [{ kind: 'text', text }] };
        },
      },
    },
  },
});
const explicit = {
  node: lookup,
  description: 'Lookup',
  input: z.strictObject({ key: z.string() }),
  result: { succeeded: (output) => ({ status: 'ok', content: [{ kind: 'text', text: output.rows[0]!.text }] }) },
} satisfies ToolMember<typeof lookup>;
const asyncMember = { ...explicit, result: { succeeded: async (output: Stable<{ rows: { text: string }[] }>): Promise<ToolResult> => ({ status: 'ok', content: [{ kind: 'text', text: output.rows[0]!.text }] }) } } satisfies ToolMember<typeof lookup>;
const scene = new Scene<{ request: { messages: { role: 'user'; content: string }[] } }, string>().add({ inline });
scene.run = (work) => work.children.inline.invoke(work.input);
const run = new Runner(scene, new Resources()).build();
const answer: Promise<string> = run.run({ request: { messages: [{ role: 'user', content: 'hello' }] } });
// @ts-expect-error Tool is not a Scene entry for Runner.
new Runner(inline, new Resources());
// @ts-expect-error Request wrapper is required.
run.run({ messages: [{ role: 'user', content: 'hello' }] });
// @ts-expect-error Schema must describe the member input.
new Tool({ policyVersion: 'v1', tools: { lookup: { ...explicit, input: z.number() } } });
// @ts-expect-error Mapping input cannot misstate the member output.
new Tool({ policyVersion: 'v1', tools: { lookup: { ...explicit, result: { succeeded: (output: number) => ({ status: 'ok', content: [{ kind: 'text', text: String(output) }] }) } } } });
// @ts-expect-error Mapping must return valid native ToolResult.
new Tool({ policyVersion: 'v1', tools: { lookup: { ...explicit, result: { succeeded: () => 'raw text' } } } });
// @ts-expect-error Tool requires explicit policy version.
new Tool({ tools: { lookup: explicit } });
void answer;
void asyncMember;

const imageTool = new Tool({ policyVersion: 'images-v1', imageContext: { retainLatestToolImages: 1 }, tools: { lookup: { ...explicit, result: { succeeded: () => ({ status: 'ok', content: [{ kind: 'image', mimeType: 'image/png', data: 'fixed-base64' }] }) } } } });
const retainedImages: number | undefined = imageTool.catalog.imageContext?.retainLatestToolImages;
void retainedImages;
// @ts-expect-error context windows require numeric counts
new Tool({ policyVersion: 'images-v1', tools: { lookup: explicit }, imageContext: { retainLatestToolImages: '1' } });

const preparedContext: import('@weiliang0121/capix-tool').ToolContextPreparation = {
  prepare(prefix) {
    const size: number = prefix.exchanges.length;
    // @ts-expect-error Preparation cannot replace the exact native exchange prefix.
    prefix.exchanges.push({});
    return size ? 'host-selected data' : undefined;
  },
};
const contextCapacity: import('@weiliang0121/capix-tool').ToolRequestContext = { maxBytes: 4096 };
new Tool({ policyVersion: 'context.v1', requestContext: contextCapacity, tools: { lookup: { ...explicit, node: new Node({ run: () => ({ rows: [] as { text: string }[] }) }) } } });
// @ts-expect-error Context capacity must be numeric.
const badCapacity: import('@weiliang0121/capix-tool').ToolRequestContext = { maxBytes: '4096' };
// @ts-expect-error Context preparation is synchronous.
const asyncPreparation: import('@weiliang0121/capix-tool').ToolContextPreparation = { prepare: async () => 'text' };
// @ts-expect-error The context capability cannot replace an entire model request.
const requestReplacement: import('@weiliang0121/capix-tool').ToolContextPreparation = { prepare: () => ({ messages: [] }) };
void preparedContext;
void badCapacity;
void asyncPreparation;
void requestReplacement;

const firstBatch = new Tool({ policyVersion: 'step.v1', afterTools: 'return', tools: { lookup: explicit } });
const observer = observeToolFeedback(firstBatch, new ModelExchanges(), (event) => {
  const phase: 'accepted' | 'handled' = event.phase;
  const status: 'ok' | 'error' = event.feedback.status;
  const digest: string = event.receipt.feedbackDigest;
  void [phase, status, digest];
});
const firstRun = new Runner(new Scene(firstBatch), new Resources(), { observations: [observer] }).build();
const response = firstRun.run({ request: { messages: [{ role: 'user', content: 'test' }] } });
const closedOrText: Promise<string | ToolHandoff> = response;
// @ts-expect-error Returning a batch does not promise a final answer.
const textOnly: Promise<string> = response;
// @ts-expect-error Unsupported completion policy.
new Tool({ policyVersion: 'step.v1', afterTools: 'pause', tools: { lookup: explicit } });
void closedOrText;
void textOnly;

const definitions = { lookup: explicit, count: { description: 'Count', input: z.strictObject({ limit: z.number() }) } };
const prepared = prepareToolCalls({ tools: definitions, policyVersion: 'declared.v1' });
const selected: ToolCallSelection<typeof definitions> = prepared.checkToolCall({ kind: 'tool-call', id: 'x', name: 'lookup', arguments: { encoding: 'json-text', text: '{}' } });
if (selected.kind === 'accepted') {
  if (selected.name === 'lookup') {
    const key: string = selected.input.key;
    void key;
    // @ts-expect-error Each name narrows its own input.
    void selected.input.limit;
  } else {
    const limit: number = selected.input.limit;
    void limit;
  }
  // @ts-expect-error Protocol preflight does not expose structural members.
  void selected.entry;
} else {
  const rejection: ToolResult = selected.result;
  void rejection;
}
// @ts-expect-error Definitions must include a schema.
prepareToolCalls({ tools: { lookup: { description: 'Lookup' } }, policyVersion: 'bad' });
// @ts-expect-error Loop policy belongs to the preset.
prepareToolCalls({ tools: definitions, policyVersion: 'bad', afterTools: 'return' });

declare const alternatives: Pick<typeof definitions, 'lookup'> | Pick<typeof definitions, 'count'>;
const alternative = prepareToolCalls({ tools: alternatives, policyVersion: 'branches.v1' }).checkToolCall({ kind: 'tool-call', id: 'alt', name: 'count', arguments: { encoding: 'json-value', value: { limit: 1 } } });
if (alternative.kind === 'accepted') {
  const value: string | number = alternative.name === 'lookup' ? alternative.input.key : alternative.input.limit;
  void value;
}
