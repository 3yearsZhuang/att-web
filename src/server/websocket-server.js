'use strict';

const { WebSocketServer } = require('ws');
const { handleMessage } = require('./websocket-handler');
const { isAllowedHostHeader, isAllowedWsOrigin } = require('./utils/request-origin');

const MAX_WS_PAYLOAD_BYTES = 16 * 1024 * 1024;

function send(socket, payload) {
  if (socket.readyState === 1) socket.send(JSON.stringify(payload));
}

function startWebSocketServer(options) {
  const clients = new Map();
  let clientId = 0;
  const wss = new WebSocketServer({
    host: options.host,
    port: options.port,
    maxPayload: MAX_WS_PAYLOAD_BYTES,
    // 防止任意网页通过跨站 WebSocket 连接本机服务（可触发评测/执行本地代码）
    verifyClient(info, callback) {
      try {
        const hostHeader = info.req?.headers?.host || '';
        const hostOk = isAllowedHostHeader(hostHeader, options.host);
        const originOk = isAllowedWsOrigin(info.origin, {
          httpPort: options.httpPort,
          boundHost: options.host,
        });
        if (!hostOk || !originOk) {
          options.logger?.warn?.('[ATT] Rejected WebSocket handshake from untrusted origin');
          callback(false, 403, 'Forbidden');
          return;
        }
        callback(true);
      } catch {
        callback(false, 403, 'Forbidden');
      }
    },
  });

  wss.on('connection', (socket) => {
    const id = ++clientId;
    let socketLLMConfig = null;
    clients.set(id, socket);
    options.logger?.info?.(`[ATT] Client #${id} connected (total: ${clients.size})`);

    socket.on('message', async (rawMessage) => {
      let message;
      try {
        message = JSON.parse(rawMessage.toString());
        socketLLMConfig = await handleMessage(message, socket, options, socketLLMConfig);
      } catch (error) {
        options.logger?.error?.('[ATT] Error:', error);
        send(socket, { type: 'error', id: message?.id, message: error.message });
      }
    });

    socket.on('close', () => {
      clients.delete(id);
      options.logger?.info?.(`[ATT] Client #${id} disconnected (total: ${clients.size})`);
    });
    socket.on('error', (error) => {
      options.logger?.warn?.(`[ATT] WebSocket client #${id} error: ${error.message}`);
    });
  });

  return new Promise((resolve, reject) => {
    wss.once('error', reject);
    wss.once('listening', () => {
      wss.off('error', reject);
      const address = wss.address();
      resolve({
        wss,
        port: address.port,
        host: address.address,
        close: () =>
          new Promise((closeResolve) => {
            for (const socket of clients.values()) socket.terminate();
            clients.clear();
            wss.close(() => closeResolve());
          }),
      });
    });
  });
}

module.exports = { startWebSocketServer };
