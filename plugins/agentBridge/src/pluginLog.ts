/*
 * AgentBridge, an Equicord userplugin
 * Copyright (c) 2026 RedStar071
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Logger } from '@utils/Logger';

import { createLog } from './log';

const logger = new Logger('AgentBridge');

/** Renderer side log, mirrored to the DevTools console. See the privacy note in log.ts before adding a message. */
export const pluginLog = createLog('plugin', { onAdd: (entry) => logger[entry.level](entry.message) });
