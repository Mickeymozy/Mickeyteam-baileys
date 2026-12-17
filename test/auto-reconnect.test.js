import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { createSocketSupervisor } from '../lib/Utils/auto-reconnect.js';

const makeSocket = () => {
    const ev = new EventEmitter();
    return { ev, end() {} };
};

const closeSocket = (socket, statusCode) => {
    socket.ev.emit('connection.update', {
        connection: 'close',
        lastDisconnect: { error: { output: { statusCode } } }
    });
};

test('reconnects after a transient disconnect', async () => {
    const sockets = [];
    const endedSockets = [];
    let resolveSecondSocket;
    const secondSocket = new Promise(resolve => {
        resolveSecondSocket = resolve;
    });
    const supervisor = createSocketSupervisor(() => {
        const socket = makeSocket();
        socket.end = error => endedSockets.push({ socket, error });
        sockets.push(socket);
        return socket;
    }, {
        initialDelayMs: 1,
        maxDelayMs: 1,
        jitter: 0,
        onSocket(socket) {
            if (sockets.length === 2) resolveSecondSocket(socket);
        }
    });

    const firstSocket = await supervisor.start();
    closeSocket(firstSocket, 408);

    assert.equal(await secondSocket, sockets[1]);
    assert.equal(supervisor.getSocket(), sockets[1]);
    assert.equal(endedSockets.length, 1);
    assert.equal(endedSockets[0].socket, firstSocket);
    supervisor.stop();
});

test('stopping after a reconnect callback cancels the scheduled retry', async () => {
    let socketCount = 0;
    let supervisor;
    supervisor = createSocketSupervisor(() => {
        socketCount++;
        return makeSocket();
    }, {
        initialDelayMs: 5,
        maxDelayMs: 5,
        jitter: 0,
        onReconnect() {
            supervisor.stop();
        }
    });

    const socket = await supervisor.start();
    closeSocket(socket, 408);
    await new Promise(resolve => setTimeout(resolve, 15));

    assert.equal(socketCount, 1);
    assert.equal(supervisor.isRunning, false);
});

test('does not retry a logged-out session or clear auth state', async () => {
    let socketCount = 0;
    let authRequired;
    const authRequiredEvent = new Promise(resolve => {
        authRequired = resolve;
    });
    const supervisor = createSocketSupervisor(() => {
        socketCount++;
        return makeSocket();
    }, {
        initialDelayMs: 1,
        maxDelayMs: 1,
        jitter: 0,
        onAuthRequired: authRequired
    });

    const socket = await supervisor.start();
    closeSocket(socket, 401);
    const details = await authRequiredEvent;

    assert.equal(details.statusCode, 401);
    assert.equal(supervisor.isRunning, false);
    assert.equal(socketCount, 1);
    supervisor.stop({ closeSocket: false });
});

test('does not retry when another connection replaces this socket', async () => {
    let socketCount = 0;
    let giveUp;
    const giveUpEvent = new Promise(resolve => {
        giveUp = resolve;
    });
    const supervisor = createSocketSupervisor(() => {
        socketCount++;
        return makeSocket();
    }, {
        initialDelayMs: 1,
        maxDelayMs: 1,
        jitter: 0,
        onGiveUp: giveUp
    });

    const socket = await supervisor.start();
    closeSocket(socket, 440);
    const details = await giveUpEvent;

    assert.equal(details.reason, 'connection-replaced');
    assert.equal(supervisor.isRunning, false);
    assert.equal(socketCount, 1);
});

test('can restart while a previous socket factory is still pending', async () => {
    const resolvers = [];
    const sockets = [];
    const supervisor = createSocketSupervisor(() => new Promise(resolve => resolvers.push(resolve)), {
        onSocket(socket) {
            sockets.push(socket);
        }
    });

    const firstAttempt = supervisor.start();
    supervisor.stop({ closeSocket: false });
    const secondAttempt = supervisor.start();
    await Promise.resolve();
    const activeSocket = makeSocket();
    resolvers[1](activeSocket);

    assert.equal(await secondAttempt, activeSocket);
    const staleSocket = makeSocket();
    resolvers[0](staleSocket);
    await firstAttempt;

    assert.equal(supervisor.getSocket(), activeSocket);
    assert.deepEqual(sockets, [activeSocket]);
    supervisor.stop();
});

test('validates retry options', () => {
    assert.throws(() => createSocketSupervisor(() => makeSocket(), { jitter: 2 }), RangeError);
    assert.throws(() => createSocketSupervisor(null), TypeError);
});
