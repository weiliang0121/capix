import type { ChildReceptionPermit } from '@weiliang0121/capix-contracts';
import { ResourceOffer } from '@weiliang0121/capix-resources';
import type { ModelReply, ToolResult } from '@weiliang0121/capix-model-provider';
import type { ModelExchanges } from './exchanges.js';
import type { ExchangeFeedbackReceipt, ExchangeIntakeReceipt, ExchangeReference, ExchangeOriginReference, ExchangePrefix, ModelExchangeBasis } from './types.js';
import { feedbackDigest, requireExchangeOperation } from './value.js';

/** Reception provenance is acquired here; business code never supplies parent/child IDs. */
export const ModelExchangeResource = new ResourceOffer({
  name: 'model-exchanges',
  timing: 'access',
  expose: (exchanges: ModelExchanges, activity) => {
    return Object.freeze({
      begin(id: string, basis: ModelExchangeBasis): ExchangeOriginReference {
        return activity.runSync('begin', {}, () => exchanges.begin(id, basis));
      },
      origin(reference: ExchangeOriginReference) {
        return activity.runSync('origin', {}, () => exchanges.origin(reference));
      },
      request(prefix: ExchangePrefix) {
        return activity.runSync('request', {}, () => exchanges.request(prefix));
      },
      intake(origin: ExchangeOriginReference, reply: ModelReply, permit?: ChildReceptionPermit, expectedIndex?: number): ExchangeIntakeReceipt {
        return activity.runSync('intake', {}, () => {
          const operation = requireExchangeOperation({ ...activity.reception(permit), position: 'model-reply' });
          return Object.freeze({ reference: exchanges.intake(origin, operation, reply, expectedIndex), operation });
        });
      },
      read(origin: ExchangeOriginReference, reference: ExchangeReference, exact = true) {
        return activity.runSync('read', {}, () => exchanges.read(origin, reference, exact));
      },
      closed(origin: ExchangeOriginReference, references: readonly ExchangeReference[]) {
        return activity.runSync('closed', {}, () => exchanges.closed(origin, references));
      },
      receive(origin: ExchangeOriginReference, reference: ExchangeReference, callId: string, result: ToolResult, permit?: ChildReceptionPermit): ExchangeFeedbackReceipt {
        return activity.runSync('receive', {}, () => {
          const operation = requireExchangeOperation({ ...activity.reception(permit), position: 'tool-feedback' });
          const next = exchanges.complete(origin, reference, callId, result, operation);
          const feedback = exchanges.read(origin, next).feedback.find((item) => item.toolCallId === callId)!;
          return Object.freeze({ reference: next, operation, feedbackDigest: feedbackDigest(feedback) });
        });
      },
      // Precheck feedback has no child relation. It must not invent reception provenance.
      complete(origin: ExchangeOriginReference, reference: ExchangeReference, callId: string, result: ToolResult) {
        return activity.runSync('complete', {}, () => exchanges.complete(origin, reference, callId, result));
      },
    });
  },
});
