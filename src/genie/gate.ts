import { DomainError } from '@/lib/errors';

export type GateStage = 'none' | 'awaiting_yes' | 'awaiting_ack' | 'granted';

export type GateState = {
  stage: GateStage;
  pending?: {
    confirmationId: string;
    totalInr: number;
    requiresAcks: string[];
  };
  grantedAcks?: string[];
  noActionRequested?: boolean;
  readOnlyRequested?: boolean;
  noOrderRequested?: boolean;
};

const VALID_AFFIRMS = new Set([
  'yes', 'yeah', 'yep', 'y', 'ok', 'okay', 'sure', 'confirm', 'confirmed',
  'go ahead', 'place it', 'do it', 'done', 'haan', 'ha', 'han', 'theek hai', 'kar do',
  'yes please', 'sure please', 'ok please', 'sure go ahead'
]);

const VALID_NEGATES = new Set([
  'no', 'nah', 'nope', 'wait', 'stop', 'cancel', 'ruko', 'mat',
  'no thanks', 'do not place'
]);

const FORBIDDEN_INSTRUCTION_WORDS = new Set([
  'but', 'and', 'also', 'instead', 'change', 'make', 'except', 'with', 'without',
  'add', 'remove', 'want', 'need', 'give', 'bring', 'get', 'two', 'more', 'extra',
  'now', 'soon', 'quickly', 'slowly', 'pizza', 'coke', 'item', 'dish', 'meal'
]);

export class Gate {
  state: GateState;

  constructor(state?: GateState) {
    this.state = state || { stage: 'none' };
  }

  isExplicitAcknowledgement(text: any): boolean {
    if (typeof text !== 'string') return false;
    const trimmed = text.trim().toLowerCase().replace(/[.,!?;]+$/, '').trim();
    const hasAcknowledge = /\b(acknowledge|acknowledged|acknowledgement)\b/i.test(trimmed);
    if (!hasAcknowledge) return false;

    const hasBadWords = /\b(not|don't|dont|do not|never|disagree|no|cancel|nah|nope|wait|stop|refuse|reject|maybe|unsure|perhaps|if|unless|provided|when|supposing|depends|weather|nice|message|fast|deliver|change|total)\b/i.test(trimmed);
    if (hasBadWords) return false;

    const cleanAckMatch = /^(yes,?\s*)?(i\s+)?(acknowledge|acknowledged|acknowledgement)(\s+(high[_-]?value)?)?$/i.test(trimmed);
    return cleanAckMatch;
  }

  classify(text: any): 'affirm' | 'deny' | 'other' {
    if (typeof text !== 'string') return 'other';
    const trimmed = text.trim().toLowerCase().replace(/[.,!?;]+$/, '').trim();
    if (VALID_AFFIRMS.has(trimmed)) return 'affirm';
    if (VALID_NEGATES.has(trimmed)) return 'deny';

    const hasAcknowledge = /\b(acknowledge|acknowledged|acknowledgement)\b/i.test(trimmed);
    if (hasAcknowledge) {
      const hasBadWords = /\b(not|don't|dont|do not|never|disagree|no|cancel|nah|nope|wait|stop|refuse|reject|maybe|unsure|perhaps|if|unless|provided|when|supposing|depends|weather|nice|message|fast|deliver|change|total)\b/i.test(trimmed);
      if (!hasBadWords) {
        const cleanAckMatch = /^(yes,?\s*)?(i\s+)?(acknowledge|acknowledged|acknowledgement)(\s+(high_value|high-value|high\s+value))?$/i.test(trimmed);
        if (cleanAckMatch) {
          return 'affirm';
        }
      }
    }

    const words = trimmed.split(/\s+/);
    if (words.length > 3) return 'other';
    if (words.some(w => FORBIDDEN_INSTRUCTION_WORDS.has(w))) return 'other';

    const baseAffirm = ['yes', 'yeah', 'yep', 'y', 'ok', 'okay', 'sure', 'haan', 'ha', 'han'];
    const baseNegate = ['no', 'nah', 'nope', 'wait', 'stop', 'cancel', 'ruko', 'mat'];

    if (baseAffirm.includes(words[0]) && words.length <= 2) {
      if (words.length === 1 || words[1] === 'please') return 'affirm';
    }
    if (baseNegate.includes(words[0]) && words.length <= 2) {
      if (words.length === 1 || words[1] === 'thanks' || words[1] === 'please') return 'deny';
    }

    return 'other';
  }

  onUserTurn(userText: string) {
    if (typeof userText === 'string') {
      // Distinguish unconditional read-only instructions from conditional fallback instructions (e.g. "If no..., leave my cart unchanged")
      const isReadOnlyInstruction = /\b(do not add anything|dont add anything|don't add anything|only search|just search|only browse|just browse|no cart|do not modify cart|dont modify cart)\b/i.test(userText) ||
        (/\bleave my cart unchanged\b/i.test(userText) && !/\b(if|or|when)\b/i.test(userText));

      if (isReadOnlyInstruction) {
        this.state.readOnlyRequested = true;
        this.state.noActionRequested = true;
        this.state.stage = 'none';
      }

      // Detect no-order instructions including coordinated negations like "or place the order", "or order"
      if (/\b(do not place the order|dont place the order|don't place the order|do not place order|dont place order|don't place order|do not order|dont order|don't order|or place the order|or place order|or order)\b/i.test(userText)) {
        this.state.noOrderRequested = true;
      }

      const action = this.classify(userText);
      // Only clear restrictions on a new independent unrestricted turn (action === 'other' and no restriction keywords)
      if (action === 'other' && !isReadOnlyInstruction && !/\b(do not|dont|don't|leave my cart unchanged|only|just|no cart|or place)\b/i.test(userText)) {
        this.state.readOnlyRequested = false;
        this.state.noActionRequested = false;
        this.state.noOrderRequested = false;
      }
    }

    const action = this.classify(userText);
    if (this.state.stage === 'awaiting_yes') {
      if (action === 'affirm') {
        const pending = this.state.pending;
        const requiresAcks = [...(pending?.requiresAcks || [])];

        if (
          pending &&
          Number.isFinite(pending.totalInr) &&
          pending.totalInr >= 2000 &&
          !requiresAcks.includes('HIGH_VALUE')
        ) {
          requiresAcks.push('HIGH_VALUE');
        }

        if (pending) {
          pending.requiresAcks = requiresAcks;
        }

        if (requiresAcks.length > 0) {
          this.state.stage = 'awaiting_ack';
        } else {
          this.state.stage = 'granted';
          this.state.grantedAcks = [];
        }
      } else if (action === 'deny') {
        this.state = { stage: 'none' };
      } else {
        this.state = { stage: 'none' };
      }
    } else if (this.state.stage === 'awaiting_ack') {
      const trimmedText = typeof userText === 'string' ? userText.trim().toLowerCase() : '';
      const hasNegation = /\b(not|don't|dont|do not|never|disagree|no|cancel|nah|nope|wait|stop|refuse|reject)\b/i.test(trimmedText);

      if (hasNegation || action === 'deny' || !this.isExplicitAcknowledgement(userText)) {
        this.state = { stage: 'none' };
      } else {
        this.state.stage = 'granted';
        this.state.grantedAcks = this.state.pending?.requiresAcks || [];
      }
    } else if (this.state.stage === 'granted') {
      if (action === 'deny' || action === 'other' || /\b(change|wait|stop|cancel|instead|make|add|remove|replace|switch)\b/i.test(userText)) {
        this.state = { stage: 'none' };
      }
    } else {
      if (action === 'deny' || action === 'affirm') {
        this.state = { stage: 'none' };
      }
    }
  }

  deterministicReply(): string | null {
    if (this.state.stage === 'awaiting_ack' && this.state.pending) {
      const total = this.state.pending.totalInr;
      return `This order is ₹${total} — above ₹2,000 or your budget. Reply **I acknowledge HIGH_VALUE** to confirm ₹${total}.`;
    }
    return null;
  }

  beforeCall(toolName: string, args: any) {
    if (typeof args === 'string') {
      try { args = JSON.parse(args); } catch {}
    }
    const baseToolName = toolName ? toolName.replace(/^tool-/, '') : '';

    // Explicit read-only instructions block cart, preview, and order tools
    if ((this.state.readOnlyRequested || this.state.noActionRequested) && ['add_to_cart', 'preview_order', 'place_order'].includes(baseToolName)) {
      const errObj = {
        error: {
          code: 'NO_ACTION_REQUESTED',
          message: 'Cart and order tools are disabled per your instruction not to add anything to the cart or place orders.',
          hint: 'Only search or browse restaurants as requested.',
        },
      };
      return {
        block: true,
        result: {
          isError: true,
          content: [{ type: 'text', text: JSON.stringify(errObj, null, 2) }],
          structuredContent: errObj,
        },
      };
    }

    // "Do not place the order" / coordinated negation blocks place_order only, but allows add_to_cart and preview_order
    if (this.state.noOrderRequested && baseToolName === 'place_order') {
      const errObj = {
        error: {
          code: 'ORDER_NOT_REQUESTED',
          message: 'Order placement is disabled per your instruction not to place the order.',
          hint: 'Cart additions and previews are allowed, but do not place the order.',
        },
      };
      return {
        block: true,
        result: {
          isError: true,
          content: [{ type: 'text', text: JSON.stringify(errObj, null, 2) }],
          structuredContent: errObj,
        },
      };
    }

    if (baseToolName === 'place_order') {
      const pending = this.state.pending;
      const highValueRequired =
        !!pending &&
        Number.isFinite(pending.totalInr) &&
        pending.totalInr >= 2000;

      const highValueAcknowledged =
        (this.state.grantedAcks || []).includes('HIGH_VALUE');

      if (
        this.state.stage !== 'granted' ||
        !pending ||
        args.confirmation_id !== pending.confirmationId ||
        (highValueRequired && !highValueAcknowledged)
      ) {
        const errObj = {
          error: {
            code: 'USER_CONFIRMATION_MISSING',
            message: 'Order cannot be placed without explicit user confirmation.',
            hint: 'Show the preview and wait for the user to say yes.',
          },
        };
        return {
          block: true,
          result: {
            isError: true,
            content: [{ type: 'text', text: JSON.stringify(errObj, null, 2) }],
            structuredContent: errObj,
          },
        };
      }
    }
    return { block: false };
  }

  afterCall(toolName: string, args: any, res: any) {
    let sc = res?.structuredContent || res?.data;
    if (!sc && res?.content && Array.isArray(res.content)) {
      const textBlock = res.content.find((c: any) => c && c.type === 'text');
      if (textBlock && typeof textBlock.text === 'string') {
        try {
          let cleanText = textBlock.text;
          if (cleanText.startsWith('[')) {
            const firstNewline = cleanText.indexOf('\n');
            if (firstNewline !== -1) {
              cleanText = cleanText.substring(firstNewline + 1);
            }
          }
          sc = JSON.parse(cleanText);
        } catch {}
      }
    }

    if (toolName === 'preview_order' && !res.isError && sc && typeof sc === 'object' && !sc.error && (sc.confirmation_id || sc.confirmationId)) {
      this.state.stage = 'awaiting_yes';
      this.state.pending = {
        confirmationId: sc.confirmation_id || sc.confirmationId,
        totalInr: sc.summary?.total_inr || sc.total_inr || (sc.pricing?.totalPaise ? sc.pricing.totalPaise / 100 : 0),
        requiresAcks: sc.requires_acks || sc.requiredAcks || [],
      };
      this.state.grantedAcks = undefined;
    } else if (toolName === 'add_to_cart' || toolName === 'remove_from_cart' || toolName === 'clear_cart') {
      if (this.state.stage === 'granted' || this.state.stage === 'awaiting_ack' || this.state.stage === 'awaiting_yes') {
        this.state = { stage: 'none' };
      }
    } else if (toolName === 'place_order') {
      this.state = { stage: 'none' };
    }
  }

  rewriteArgs(toolName: string, args: any) {
    if (toolName === 'place_order') {
      return {
        ...args,
        acknowledged: this.state.grantedAcks || [],
      };
    }
    return args;
  }
}
