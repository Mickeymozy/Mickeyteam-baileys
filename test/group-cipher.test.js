import assert from 'node:assert/strict';
import test from 'node:test';
import { GroupCipher } from '../lib/Signal/Group/group_cipher.js';
import { SenderKeyState } from '../lib/Signal/Group/sender-key-state.js';

test('derives skipped sender message keys from the chain key', () => {
    const cipher = new GroupCipher({}, {});
    const state = new SenderKeyState(1, 0, Buffer.alloc(32, 1));

    const messageKey = cipher.getSenderKey(state, 2);

    assert.equal(messageKey.getIteration(), 2);
    assert.equal(state.getSenderChainKey().getIteration(), 3);
    assert.equal(state.hasSenderMessageKey(0), true);
    assert.equal(state.hasSenderMessageKey(1), true);
});

test('uses a stored skipped key for an out-of-order group message', () => {
    const cipher = new GroupCipher({}, {});
    const state = new SenderKeyState(1, 0, Buffer.alloc(32, 1));

    cipher.getSenderKey(state, 2);
    const skippedMessageKey = cipher.getSenderKey(state, 1);

    assert.equal(skippedMessageKey.getIteration(), 1);
    assert.equal(state.hasSenderMessageKey(1), false);
    assert.equal(state.getSenderChainKey().getIteration(), 3);
});
