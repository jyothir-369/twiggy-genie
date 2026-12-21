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
};

const AFFIRMATION_REGEX = /^(yes|yeah|yep|y|ok|okay|sure|confirm|confirmed|go ahead|place it|do it|done|haan|ha|han|theek hai|kar do)\b/i;
const NEGATION_REGEX = /^(no|nah|nope|wait|stop|cancel|ruko|mat)\b/i;

export class Gate {
  state: GateState;

  constructor(state?: GateState) {
    this.state = state || { stage: 'none' };
  }

  classify(text: any): 'affirm' | 'deny' | 'other' {
    if (typeof text !== 'string') return 'other';
    const trimmed = text.trim();
    const words = trimmed.split(/\s+/);
    if (words.length > 6) return 'other';
    if (AFFIRMATION_REGEX.test(trimmed)) return 'affirm';
    if (NEGATION_REGEX.test(trimmed)) return 'deny';
    return 'other';
  }

  onUserTurn(userText: string) {
    const action = this.classify(userText);
    if (this.state.stage === 'awaiting_yes') {
      if (action === 'affirm') {
        const requiresAcks = this.state.pending?.requiresAcks || [];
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
      if (action === 'affirm') {
        this.state.stage = 'granted';
        this.state.grantedAcks = this.state.pending?.requiresAcks || [];
      } else {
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
      return `This order is ₹${total} — above ₹2,000 or your budget. Reply **yes** again to confirm ₹${total}.`;
    }
    return null;
  }

  beforeCall(toolName: string, args: any) {
    if (toolName === 'place_order') {
      console.log('Gate beforeCall place_order stage:', this.state.stage, 'pending:', this.state.pending, 'args:', args);
      if (this.state.stage !== 'granted' || !this.state.pending || args.confirmation_id !== this.state.pending.confirmationId) {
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
    if (toolName === 'preview_order' && !res.isError && res.structuredContent) {
      const sc = res.structuredContent as any;
      this.state.stage = 'awaiting_yes';
      this.state.pending = {
        confirmationId: sc.confirmation_id || sc.confirmationId,
        totalInr: sc.summary?.total_inr || sc.total_inr || sc.pricing?.totalPaise / 100 || 0,
        requiresAcks: sc.requires_acks || sc.requiredAcks || [],
      };
      this.state.grantedAcks = undefined;
    } else if (toolName === 'add_to_cart' || toolName === 'remove_from_cart' || toolName === 'clear_cart') {
      this.state = { stage: 'none' };
    } else if (toolName === 'place_order' && !res.isError) {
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
