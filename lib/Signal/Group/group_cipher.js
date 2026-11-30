/* LYNCX Baileys maintained distribution. Upstream notices and license are preserved in LICENSE and NOTICE.md. */
import { decrypt, encrypt } from 'libsignal/src/crypto.js';
import { SenderKeyMessage } from './sender-key-message.js';

export class GroupCipher {
    constructor(senderKeyStore, senderKeyName) {
        this.senderKeyStore = senderKeyStore;
        this.senderKeyName = senderKeyName;
    }

    async encrypt(paddedPlaintext) {
        const record = await this.senderKeyStore.loadSenderKey(this.senderKeyName);
        if (!record) {
            const err = new Error('No SenderKeyRecord found for encryption');
            err.code = 'MISSING_SENDER_KEY_RECORD';
            err.senderKeyName = this.senderKeyName;
            throw err;
        }

        const senderKeyState = record.getSenderKeyState();
        if (!senderKeyState) {
            const err = new Error('No session to encrypt message');
            err.code = 'MISSING_SENDER_KEY_SESSION';
            err.senderKeyName = this.senderKeyName;
            throw err;
        }

        const iteration = senderKeyState.getSenderChainKey().getIteration();
        const senderKey = this.getSenderKey(senderKeyState, iteration === 0 ? 0 : iteration + 1);
        const ciphertext = await this.getCipherText(
            senderKey.getIv(),
            senderKey.getCipherKey(),
            paddedPlaintext
        );
        const senderKeyMessage = new SenderKeyMessage(
            senderKeyState.getKeyId(),
            senderKey.getIteration(),
            ciphertext,
            senderKeyState.getSigningKeyPrivate()
        );

        await this.senderKeyStore.storeSenderKey(this.senderKeyName, record);
        return senderKeyMessage.serialize();
    }

    async decrypt(senderKeyMessageBytes) {
        const record = await this.senderKeyStore.loadSenderKey(this.senderKeyName);
        if (!record) {
            const err = new Error('No SenderKeyRecord found for decryption');
            err.code = 'MISSING_SENDER_KEY_RECORD';
            err.senderKeyName = this.senderKeyName;
            throw err;
        }

        const senderKeyMessage = new SenderKeyMessage(null, null, null, null, senderKeyMessageBytes);
        const keyId = senderKeyMessage.getKeyId();
        const senderKeyState = record.getSenderKeyState(keyId);

        if (!senderKeyState) {
            const err = new Error(`No session found to decrypt message (keyId=${keyId})`);
            err.code = 'MISSING_SENDER_KEY_SESSION';
            err.keyId = keyId;
            err.senderKeyName = this.senderKeyName;
            throw err;
        }

        senderKeyMessage.verifySignature(senderKeyState.getSigningKeyPublic());
        const senderKey = this.getSenderKey(senderKeyState, senderKeyMessage.getIteration());
        const plaintext = await this.getPlainText(
            senderKey.getIv(),
            senderKey.getCipherKey(),
            senderKeyMessage.getCipherText()
        );

        await this.senderKeyStore.storeSenderKey(this.senderKeyName, record);
        return plaintext;
    }

    getSenderKey(senderKeyState, iteration) {
        let senderChainKey = senderKeyState.getSenderChainKey();
        if (senderChainKey.getIteration() > iteration) {
            if (senderKeyState.hasSenderMessageKey(iteration)) {
                const messageKey = senderKeyState.removeSenderMessageKey(iteration);
                if (!messageKey) {
                    const err = new Error('No sender message key found for iteration');
                    err.code = 'MISSING_SENDER_MESSAGE_KEY';
                    err.iteration = iteration;
                    throw err;
                }
                return messageKey;
            }
            const err = new Error(`Received message with old counter: ${senderChainKey.getIteration()}, ${iteration}`);
            err.code = 'OLD_SENDER_KEY_COUNTER';
            throw err;
        }

        if (iteration - senderChainKey.getIteration() > 2000) {
            const err = new Error('Over 2000 messages into the future!');
            err.code = 'FUTURE_SENDER_KEY_COUNTER';
            throw err;
        }

        while (senderChainKey.getIteration() < iteration) {
            senderKeyState.addSenderMessageKey(senderChainKey.getSenderMessageKey());
            senderChainKey = senderChainKey.getNext();
        }

        senderKeyState.setSenderChainKey(senderChainKey.getNext());
        return senderChainKey.getSenderMessageKey();
    }

    async getPlainText(iv, key, ciphertext) {
        try {
            return decrypt(key, ciphertext, iv);
        } catch (_) {
            const err = new Error('InvalidMessageException');
            err.code = 'INVALID_GROUP_MESSAGE';
            throw err;
        }
    }

    async getCipherText(iv, key, plaintext) {
        try {
            return encrypt(key, plaintext, iv);
        } catch (_) {
            const err = new Error('InvalidMessageException');
            err.code = 'GROUP_ENCRYPT_FAILED';
            throw err;
        }
    }
}
