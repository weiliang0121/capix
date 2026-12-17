import type { InvocationIdentity, InvocationRelationIdentity } from '@weiliang0121/capix-contracts';
import { equalData } from '@weiliang0121/capix-platform/equal';
import { feedbackDigest, requireExchangeFeedbackReceipt, requireExchangeIntakeReceipt, type ExchangeFeedbackReceipt, type ExchangeIntakeReceipt, type ModelExchanges } from '@weiliang0121/capix-model-exchanges';
import type { ToolFeedback } from '@weiliang0121/capix-model-provider';
import type { Tool } from './tool.js';

export interface ToolFeedbackObservation {
  readonly phase: 'accepted' | 'handled';
  readonly name: string;
  readonly receipt: ExchangeFeedbackReceipt;
  readonly feedback: ToolFeedback;
}

// Consume only the synchronous part of the host's observation protocol. Passive
// progress has a phase but deliberately carries no reception output.
interface Binding {
  readonly identity: InvocationIdentity;
  readonly description?: { readonly id?: string };
}
interface Fact {
  readonly kind: string;
  readonly identity: InvocationIdentity;
  readonly relation?: InvocationRelationIdentity;
  readonly change?: { readonly kind: string; readonly output?: unknown };
}

/** Install on a Runner before build. Each Tool invocation owns its own direct child identities. */
export function observeToolFeedback(tool: Pick<Tool<{}>, 'id' | 'stages'>, exchanges: ModelExchanges, receive: (event: ToolFeedbackObservation) => void) {
  if (typeof receive !== 'function') throw new TypeError('A synchronous Tool feedback consumer is required');
  const { id, stages } = tool;
  const members = new Map(stages.tools.map(({ structureId, name }) => [structureId, name]));
  const children = new WeakMap<object, Map<string, string>>();
  return {
    bindInvocation({ identity, description }: Binding, parent?: object) {
      const structure = description?.id;
      if (parent && structure) children.get(parent)?.set(identity.contextId, structure);
      if (structure !== id) return { observe() {} };

      const contextId = identity.contextId;
      const direct = new Map<string, string>();
      let current: string | undefined;
      const observer = {
        observe(fact: Fact) {
          if (fact.kind !== 'relation') return;
          const { relation, change } = fact;
          if (!relation || !change || (change.kind !== 'accepted' && change.kind !== 'handled')) return;
          const { childContextId } = relation;
          const child = direct.get(childContextId);
          if (!child || contextId !== fact.identity.contextId || contextId !== relation.parentContextId) throw new Error('Tool observation has no matching direct child');
          direct.delete(childContextId);

          // A tool call ID can also look like a model key. Use the bound structure.
          function read({ operation, reference }: ExchangeIntakeReceipt) {
            if (operation.parentContextId !== contextId || operation.childContextId !== childContextId || reference.collection !== exchanges.id) throw new Error('Tool observation differs from reception provenance');
            const entry = exchanges.get(reference.id);
            if (!entry || entry.revision !== reference.revision) throw new Error('Tool observation requires the exact exchange revision');
            return entry;
          }
          if (child === stages.model) {
            const receipt = requireExchangeIntakeReceipt(change.output);
            const entry = read(receipt);
            if (change.kind !== 'accepted' || receipt.operation.position !== 'model-reply' || !equalData(entry.operation, receipt.operation)) throw new Error('Tool observation differs from model intake');
            current = entry.id;
            return;
          }
          const receipt = requireExchangeFeedbackReceipt(change.output);
          const entry = read(receipt);
          const operation = receipt.operation;
          const name = members.get(child);
          const call = entry.reply.output.find((item) => item.kind === 'tool-call' && item.id === relation.key);
          const feedback = entry.feedback.find((item) => item.toolCallId === relation.key);
          const installed = entry.receptions.find((item) => item.callId === relation.key);
          if (!name || entry.id !== current || call?.kind !== 'tool-call' || call.name !== name || operation.position !== 'tool-feedback' || !equalData(installed?.operation, operation) || !feedback || feedbackDigest(feedback) !== receipt.feedbackDigest) throw new Error('Tool observation differs from installed feedback');
          return receive(Object.freeze({ phase: change.kind, name, receipt, feedback }));
        },
      };
      children.set(observer, direct);
      return observer;
    },
  };
}
