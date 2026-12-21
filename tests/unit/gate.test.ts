import { describe, it, expect } from 'vitest';
import { Gate } from '@/genie/gate';

describe('Gate Unit Tests', () => {
  it('1. Gate.classify enforces word-count boundary (<= 6 words vs 7+ words)', () => {
    const gate = new Gate();

    // <= 6 words affirmation
    expect(gate.classify('yes')).toBe('affirm');
    expect(gate.classify('sure go ahead')).toBe('affirm');
    expect(gate.classify('place it right now please')).toBe('affirm'); // 6 words

    // 7+ words affirmation -> classified as 'other'
    expect(gate.classify('yes please place the order right now for me')).toBe('other'); // 9 words

    // Denials
    expect(gate.classify('no')).toBe('deny');
    expect(gate.classify('cancel this order')).toBe('deny');
    expect(gate.classify('no do not place this order because I changed my mind')).toBe('other'); // 11 words
  });

  it('2. Full state transitions: none -> awaiting_yes -> granted', () => {
    const gate = new Gate();
    expect(gate.state.stage).toBe('none');

    // Simulate preview_order result
    gate.afterCall('preview_order', {}, {
      isError: false,
      structuredContent: {
        confirmation_id: 'cnf_test123',
        total_inr: 500,
        requires_acks: [],
      },
    });

    expect(gate.state.stage).toBe('awaiting_yes');
    expect(gate.state.pending?.confirmationId).toBe('cnf_test123');

    // User says yes
    gate.onUserTurn('yes');
    expect(gate.state.stage).toBe('granted');
    expect(gate.state.grantedAcks).toEqual([]);

    // beforeCall place_order should be allowed
    const decision = gate.beforeCall('place_order', { confirmation_id: 'cnf_test123' });
    expect(decision.block).toBe(false);

    const rewritten = gate.rewriteArgs('place_order', { confirmation_id: 'cnf_test123' });
    expect(rewritten.acknowledged).toEqual([]);
  });

  it('3. High value / over-budget transition: awaiting_yes -> awaiting_ack -> granted', () => {
    const gate = new Gate();

    gate.afterCall('preview_order', {}, {
      isError: false,
      structuredContent: {
        confirmation_id: 'cnf_highval',
        total_inr: 2500,
        requires_acks: ['HIGH_VALUE'],
      },
    });

    expect(gate.state.stage).toBe('awaiting_yes');

    // First user yes -> moves to awaiting_ack
    gate.onUserTurn('yes');
    expect(gate.state.stage).toBe('awaiting_ack');
    expect(gate.deterministicReply()).toContain('above ₹2,000');

    // Second user yes -> granted with required acks
    gate.onUserTurn('yes');
    expect(gate.state.stage).toBe('granted');
    expect(gate.state.grantedAcks).toEqual(['HIGH_VALUE']);

    const rewritten = gate.rewriteArgs('place_order', { confirmation_id: 'cnf_highval' });
    expect(rewritten.acknowledged).toEqual(['HIGH_VALUE']);
  });

  it('4. beforeCall blocks place_order when stage is not granted or confirmation_id mismatches', () => {
    const gate = new Gate();

    // Stage is none
    let decision = gate.beforeCall('place_order', { confirmation_id: 'cnf_123' });
    expect(decision.block).toBe(true);

    gate.afterCall('preview_order', {}, {
      isError: false,
      structuredContent: { confirmation_id: 'cnf_123', total_inr: 300, requires_acks: [] },
    });

    // Stage is awaiting_yes (not yet granted)
    decision = gate.beforeCall('place_order', { confirmation_id: 'cnf_123' });
    expect(decision.block).toBe(true);

    // Mismatched confirmation id
    gate.onUserTurn('yes');
    expect(gate.state.stage).toBe('granted');
    decision = gate.beforeCall('place_order', { confirmation_id: 'cnf_wrong' });
    expect(decision.block).toBe(true);
  });
});
