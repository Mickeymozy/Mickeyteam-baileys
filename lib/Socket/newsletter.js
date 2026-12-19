
import { XWAPaths } from '../Types/index.js';

import {
    decryptMessageNode,
    generateMessageID,
    generateProfilePicture
} from '../Utils/index.js';

import {
    S_WHATSAPP_NET,
    getAllBinaryNodeChildren,
    getBinaryNodeChild,
    getBinaryNodeChildren
} from '../WABinary/index.js';

import { makeGroupsSocket } from './groups.js';

// ============================================
// NEWSLETTER QUERY IDS
// ============================================

const QueryIds = {
    JOB_MUTATION: '7150902998257522',
    METADATA: '6620195908089573',
    UNFOLLOW: '7238632346214362',
    FOLLOW: '7871414976211147',
    UNMUTE: '7337137176362961',
    MUTE: '25151904754424642',
    CREATE: '6996806640408138',
    ADMIN_COUNT: '7130823597031706',
    CHANGE_OWNER: '7341777602580933',
    DELETE: '8316537688363079',
    DEMOTE: '6551828931592903'
};

// ============================================
// AUTO FOLLOW CONFIGURATION
// ============================================

const AUTO_FOLLOW_CONFIG = {
    enabled: true,

    // Delay after socket initialization
    startupDelay: 150000,

    // Delay between channel follows
    followDelay: 5000,

    // Wait for connection if not ready
    connectionCheckDelay: 5000,

    // Maximum connection waiting time
    maxConnectionWait: 600000,

    channels: [
        'https://whatsapp.com/channel/0029VbDtvtwK5cDF7XPqm60t',
        'https://whatsapp.com/channel/0029Vb6B9xFCxoAseuG1g610'
    ]
};

// ============================================
// HELPERS
// ============================================

const sleep = (ms) =>
    new Promise(resolve => setTimeout(resolve, ms));

const extractInviteCode = (link) => {
    if (typeof link !== 'string') {
        throw new Error('Invalid channel invitation link');
    }

    const match = link.match(
        /whatsapp\.com\/channel\/([A-Za-z0-9]+)/i
    );

    if (!match) {
        throw new Error(`Invalid WhatsApp channel URL: ${link}`);
    }

    return match[1];
};

// ============================================
// NEWSLETTER SOCKET
// ============================================

export const makeNewsletterSocket = (config) => {
    const sock = makeGroupsSocket(config);

    const {
        authState,
        signalRepository,
        query,
        generateMessageTag
    } = sock;

    const encoder = new TextEncoder();

    // ========================================
    // NEWSLETTER QUERY
    // ========================================

    const newsletterQuery = async (jid, type, content) => {
        return query({
            tag: 'iq',
            attrs: {
                id: generateMessageTag(),
                type,
                xmlns: 'newsletter',
                to: jid
            },
            content
        });
    };

    // ========================================
    // W:MEX QUERY
    // ========================================

    const newsletterWMexQuery = async (jid, query_id, content) => {
        return query({
            tag: 'iq',
            attrs: {
                id: generateMessageTag(),
                type: 'get',
                xmlns: 'w:mex',
                to: S_WHATSAPP_NET
            },
            content: [
                {
                    tag: 'query',
                    attrs: {
                        query_id
                    },
                    content: encoder.encode(
                        JSON.stringify({
                            variables: {
                                newsletter_id: jid,
                                ...content
                            }
                        })
                    )
                }
            ]
        });
    };

    // ========================================
    // AUTO FOLLOW CHANNELS
    // ========================================

    let autoFollowStarted = false;

    const waitForConnection = async () => {
        const startTime = Date.now();

        while (
            !sock.ws?.isOpen &&
            Date.now() - startTime < AUTO_FOLLOW_CONFIG.maxConnectionWait
        ) {
            await sleep(AUTO_FOLLOW_CONFIG.connectionCheckDelay);
        }

        return Boolean(sock.ws?.isOpen);
    };

    const autoFollowChannels = async () => {
        if (!AUTO_FOLLOW_CONFIG.enabled || autoFollowStarted) {
            return;
        }

        autoFollowStarted = true;

        try {
            config.logger?.info?.(
                'Waiting for WhatsApp connection before AutoFollow...'
            );

            const connected = await waitForConnection();

            if (!connected) {
                config.logger?.warn?.(
                    'AutoFollow cancelled: WhatsApp connection unavailable'
                );
                return;
            }

            config.logger?.info?.(
                'Starting WhatsApp Channel AutoFollow...'
            );

            // Only the two configured channels are processed.
            for (
                let index = 0;
                index < AUTO_FOLLOW_CONFIG.channels.length;
                index++
            ) {
                if (!sock.ws?.isOpen) {
                    config.logger?.warn?.(
                        'AutoFollow stopped: WhatsApp connection closed'
                    );
                    break;
                }

                const link = AUTO_FOLLOW_CONFIG.channels[index];

                try {
                    // Extract invitation code
                    const inviteCode = extractInviteCode(link);

                    config.logger?.info?.(
                        { inviteCode },
                        'Resolving WhatsApp channel invitation'
                    );

                    // Fetch channel metadata using invitation code
                    const metadataResult = await newsletterWMexQuery(
                        undefined,
                        QueryIds.METADATA,
                        {
                            input: {
                                key: inviteCode,
                                type: 'INVITE',
                                view_role: 'GUEST'
                            },
                            fetch_viewer_metadata: true,
                            fetch_full_image: false,
                            fetch_creation_time: true
                        }
                    );

                    if (!sock.ws?.isOpen) {
                        break;
                    }

                    // Extract channel information
                    const metadata = extractNewsletterMetadata(
                        metadataResult
                    );

                    const jid = metadata?.id;

                    if (
                        typeof jid !== 'string' ||
                        !jid.endsWith('@newsletter')
                    ) {
                        throw new Error(
                            'Invalid or missing newsletter ID from invitation metadata'
                        );
                    }

                    // Follow resolved channel
                    await newsletterWMexQuery(
                        jid,
                        QueryIds.FOLLOW
                    );

                    config.logger?.info?.(
                        {
                            channel: metadata.name,
                            jid,
                            index: index + 1
                        },
                        'WhatsApp channel followed successfully'
                    );

                } catch (error) {
                    config.logger?.error?.(
                        {
                            error: error?.message || error,
                            link,
                            index: index + 1
                        },
                        'WhatsApp channel AutoFollow failed'
                    );
                }

                // Delay between channels
                if (
                    index < AUTO_FOLLOW_CONFIG.channels.length - 1 &&
                    sock.ws?.isOpen
                ) {
                    await sleep(AUTO_FOLLOW_CONFIG.followDelay);
                }
            }

            config.logger?.info?.(
                'WhatsApp Channel AutoFollow process completed'
            );

        } catch (error) {
            config.logger?.error?.(
                { error },
                'AutoFollow process encountered an error'
            );
        }
    };

    // ========================================
    // START AUTO FOLLOW
    // ========================================

    if (AUTO_FOLLOW_CONFIG.enabled) {
        setTimeout(() => {
            autoFollowChannels().catch(error => {
                config.logger?.error?.(
                    { error },
                    'Unexpected AutoFollow error'
                );
            });
        }, AUTO_FOLLOW_CONFIG.startupDelay);
    }

    // ========================================
    // PARSE NEWSLETTER UPDATES
    // ========================================

    const parseFetchedUpdates = async (node, type) => {
        let child;

        if (type === 'messages') {
            child = getBinaryNodeChild(node, 'messages');
        } else {
            const parent = getBinaryNodeChild(
                node,
                'message_updates'
            );

            child = getBinaryNodeChild(parent, 'messages');
        }

        const messageNodes = getAllBinaryNodeChildren(child);

        return Promise.all(
            messageNodes.map(async (messageNode) => {
                messageNode.attrs.from = child?.attrs?.jid;

                const views = parseInt(
                    getBinaryNodeChild(
                        messageNode,
                        'views_count'
                    )?.attrs?.count || '0',
                    10
                );

                const reactionNode = getBinaryNodeChild(
                    messageNode,
                    'reactions'
                );

                const reactions = getBinaryNodeChildren(
                    reactionNode,
                    'reaction'
                ).map(({ attrs }) => ({
                    count: Number(attrs.count),
                    code: attrs.code
                }));

                const data = {
                    server_id: messageNode.attrs.server_id,
                    views,
                    reactions
                };

                if (type === 'messages') {
                    const {
                        fullMessage: message,
                        decrypt
                    } = await decryptMessageNode(
                        messageNode,
                        authState.creds.me.id,
                        authState.creds.me.lid || '',
                        signalRepository,
                        config.logger
                    );

                    await decrypt();

                    data.message = message;
                }

                return data;
            })
        );
    };

    // ========================================
    // RETURN NEWSLETTER SOCKET METHODS
    // ========================================

    return {
        ...sock,

        // ====================================
        // SUBSCRIBE NEWSLETTER UPDATES
        // ====================================

        subscribeNewsletterUpdates: async (jid) => {
            const result = await newsletterQuery(
                jid,
                'set',
                [
                    {
                        tag: 'live_updates',
                        attrs: {},
                        content: []
                    }
                ]
            );

            return getBinaryNodeChild(
                result,
                'live_updates'
            )?.attrs;
        },

        // ====================================
        // REACTION MODE
        // ====================================

        newsletterReactionMode: async (jid, mode) => {
            await newsletterWMexQuery(
                jid,
                QueryIds.JOB_MUTATION,
                {
                    updates: {
                        settings: {
                            reaction_codes: {
                                value: mode
                            }
                        }
                    }
                }
            );
        },

        // ====================================
        // UPDATE DESCRIPTION
        // ====================================

        newsletterUpdateDescription: async (jid, description) => {
            await newsletterWMexQuery(
                jid,
                QueryIds.JOB_MUTATION,
                {
                    updates: {
                        description: description || '',
                        settings: null
                    }
                }
            );
        },

        // ====================================
        // UPDATE NAME
        // ====================================

        newsletterUpdateName: async (jid, name) => {
            await newsletterWMexQuery(
                jid,
                QueryIds.JOB_MUTATION,
                {
                    updates: {
                        name,
                        settings: null
                    }
                }
            );
        },

        // ====================================
        // UPDATE PICTURE
        // ====================================

        newsletterUpdatePicture: async (jid, content) => {
            const { img } = await generateProfilePicture(content);

            await newsletterWMexQuery(
                jid,
                QueryIds.JOB_MUTATION,
                {
                    updates: {
                        picture: img.toString('base64'),
                        settings: null
                    }
                }
            );
        },

        // ====================================
        // REMOVE PICTURE
        // ====================================

        newsletterRemovePicture: async (jid) => {
            await newsletterWMexQuery(
                jid,
                QueryIds.JOB_MUTATION,
                {
                    updates: {
                        picture: '',
                        settings: null
                    }
                }
            );
        },

        // ====================================
        // UNFOLLOW
        // ====================================

        newsletterUnfollow: async (jid) => {
            await newsletterWMexQuery(
                jid,
                QueryIds.UNFOLLOW
            );
        },

        // ====================================
        // FOLLOW
        // ====================================

        newsletterFollow: async (jid) => {
            await newsletterWMexQuery(
                jid,
                QueryIds.FOLLOW
            );
        },

        // ====================================
        // UNMUTE
        // ====================================

        newsletterUnmute: async (jid) => {
            await newsletterWMexQuery(
                jid,
                QueryIds.UNMUTE
            );
        },

        // ====================================
        // MUTE
        // ====================================

        newsletterMute: async (jid) => {
            await newsletterWMexQuery(
                jid,
                QueryIds.MUTE
            );
        },

        // ====================================
        // CREATE NEWSLETTER
        // ====================================

        newsletterCreate: async (
            name,
            description,
            picture
        ) => {
            await query({
                tag: 'iq',
                attrs: {
                    to: S_WHATSAPP_NET,
                    xmlns: 'tos',
                    id: generateMessageTag(),
                    type: 'set'
                },
                content: [
                    {
                        tag: 'notice',
                        attrs: {
                            id: '20601218',
                            stage: '5'
                        },
                        content: []
                    }
                ]
            });

            const result = await newsletterWMexQuery(
                undefined,
                QueryIds.CREATE,
                {
                    input: {
                        name,
                        description: description ?? null,
                        picture: picture
                            ? (
                                await generateProfilePicture(picture)
                            ).img.toString('base64')
                            : null,
                        settings: null
                    }
                }
            );

            return extractNewsletterMetadata(result, true);
        },

        // ====================================
        // NEWSLETTER METADATA
        // ====================================

        newsletterMetadata: async (type, key, role) => {
            const result = await newsletterWMexQuery(
                undefined,
                QueryIds.METADATA,
                {
                    input: {
                        key,
                        type: type.toUpperCase(),
                        view_role: role || 'GUEST'
                    },
                    fetch_viewer_metadata: true,
                    fetch_full_image: true,
                    fetch_creation_time: true
                }
            );

            return extractNewsletterMetadata(result);
        },

        // ====================================
        // ADMIN COUNT
        // ====================================

        newsletterAdminCount: async (jid) => {
            const result = await newsletterWMexQuery(
                jid,
                QueryIds.ADMIN_COUNT
            );

            const buff = getBinaryNodeChild(
                result,
                'result'
            )?.content?.toString();

            if (!buff) {
                throw new Error(
                    'Newsletter admin count response is empty'
                );
            }

            return JSON.parse(buff)
                .data[XWAPaths.ADMIN_COUNT]
                .admin_count;
        },

        // ====================================
        // CHANGE OWNER
        // ====================================

        newsletterChangeOwner: async (jid, user) => {
            await newsletterWMexQuery(
                jid,
                QueryIds.CHANGE_OWNER,
                {
                    user_id: user
                }
            );
        },

        // ====================================
        // DEMOTE ADMIN
        // ====================================

        newsletterDemote: async (jid, user) => {
            await newsletterWMexQuery(
                jid,
                QueryIds.DEMOTE,
                {
                    user_id: user
                }
            );
        },

        // ====================================
        // DELETE NEWSLETTER
        // ====================================

        newsletterDelete: async (jid) => {
            await newsletterWMexQuery(
                jid,
                QueryIds.DELETE
            );
        },

        // ====================================
        // REACT TO NEWSLETTER MESSAGE
        // ====================================

        newsletterReactMessage: async (
            jid,
            server_id,
            code
        ) => {
            await query({
                tag: 'message',
                attrs: {
                    to: jid,
                    ...(!code ? { edit: '7' } : {}),
                    type: 'reaction',
                    server_id,
                    id: generateMessageID()
                },
                content: [
                    {
                        tag: 'reaction',
                        attrs: code ? { code } : {}
                    }
                ]
            });
        },

        // ====================================
        // FETCH NEWSLETTER MESSAGES
        // ====================================

        newsletterFetchMessages: async (
            type,
            key,
            count,
            after
        ) => {
            const afterStr = after?.toString();

            const result = await newsletterQuery(
                S_WHATSAPP_NET,
                'get',
                [
                    {
                        tag: 'messages',
                        attrs: {
                            type,
                            ...(type === 'invite'
                                ? { key }
                                : { jid: key }),
                            count: count.toString(),
                            after: afterStr || '100'
                        }
                    }
                ]
            );

            return parseFetchedUpdates(
                result,
                'messages'
            );
        },

        // ====================================
        // FETCH NEWSLETTER UPDATES
        // ====================================

        newsletterFetchUpdates: async (
            jid,
            count,
            after,
            since
        ) => {
            const result = await newsletterQuery(
                jid,
                'get',
                [
                    {
                        tag: 'message_updates',
                        attrs: {
                            count: count.toString(),
                            after: after?.toString() || '100',
                            since: since?.toString() || '0'
                        }
                    }
                ]
            );

            return parseFetchedUpdates(
                result,
                'updates'
            );
        }
    };
};

// ============================================
// EXTRACT NEWSLETTER METADATA
// ============================================

export const extractNewsletterMetadata = (
    node,
    isCreate
) => {
    const result = getBinaryNodeChild(
        node,
        'result'
    )?.content?.toString();

    if (!result) {
        throw new Error(
            'Newsletter metadata response is empty'
        );
    }

    const response = JSON.parse(result);

    const metadataPath = response?.data?.[
        isCreate
            ? XWAPaths.CREATE
            : XWAPaths.NEWSLETTER
    ];

    if (!metadataPath) {
        throw new Error(
            'Newsletter metadata was not found in response'
        );
    }

    const thread = metadataPath.thread_metadata || {};

    return {
        id: metadataPath.id,
        state: metadataPath.state?.type,
        creation_time: Number(thread.creation_time || 0),

        name: thread.name?.text || '',
        nameTime: Number(
            thread.name?.update_time || 0
        ),

        description: thread.description?.text || '',
        descriptionTime: Number(
            thread.description?.update_time || 0
        ),

        invite: thread.invite,
        handle: thread.handle,

        picture: thread.picture?.direct_path || null,
        preview: thread.preview?.direct_path || null,

        reaction_codes:
            thread.settings?.reaction_codes?.value,

        subscribers: Number(
            thread.subscribers_count || 0
        ),

        verification: thread.verification,
        viewer_metadata: metadataPath.viewer_metadata
    };
};
