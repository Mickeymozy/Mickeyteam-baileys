import assert from 'node:assert/strict';
import test from 'node:test';
import { MessageRetryManager, RetryReason } from '../lib/Utils/message-retry-manager.js';

const makeManager = () => new MessageRetryManager({ debug() {}, warn() {} });

test('parses retry error codes and rejects unknown values', () => {
    const manager = makeManager();

    assert.equal(manager.parseRetryErrorCode('7'), RetryReason.SignalErrorBadMac);
    assert.equal(manager.parseRetryErrorCode('not-a-code'), undefined);
    assert.equal(manager.parseRetryErrorCode('99'), RetryReason.UnknownError);
});

test('recreates a Signal session immediately after a MAC error during cooldown', () => {
    const manager = makeManager();
    const firstAttempt = manager.shouldRecreateSession('peer@s.whatsapp.net', true);
    const macError = manager.parseRetryErrorCode('7');
    const retry = manager.shouldRecreateSession('peer@s.whatsapp.net', true, macError);

    assert.equal(firstAttempt.recreate, true);
    assert.equal(retry.recreate, true);
    assert.match(retry.reason, /MAC error/);
    assert.equal(manager.statistics.sessionRecreations, 2);
});

test('does not recreate a healthy session again for a non-MAC error during cooldown', () => {
    const manager = makeManager();
    manager.shouldRecreateSession('peer@s.whatsapp.net', true);

    const retry = manager.shouldRecreateSession(
        'peer@s.whatsapp.net',
        true,
        manager.parseRetryErrorCode('1')
    );

    assert.equal(retry.recreate, false);
});
