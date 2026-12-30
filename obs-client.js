// obs-client.js
const WebSocket = require('ws');
const crypto = require('crypto');
const EventEmitter = require('events');

class ObsClient extends EventEmitter {
  constructor() {
    super();
    this.ws = null;
    this.connected = false;
    this.identified = false;
    this.pendingRequests = new Map();
    this.reconnectTimer = null;
    this.reconnectAttempts = 0;
    this.config = { host: '127.0.0.1', port: 4455, password: '' };
    this.manualDisconnect = false;
    this.connecting = false;
  }

  connect(host, port, password) {
    this.manualDisconnect = false;
    this.config = { host, port, password };
    this._cleanup();
    this.reconnectAttempts = 0;
    this._connect();
  }

  _connect() {
    const { host, port, password } = this.config;
    this.connecting = true;
    this.emit('status', 'connecting');
    this.emit('log', `Создание WebSocket: ws://${host}:${port}`);

    try {
      this.ws = new WebSocket(`ws://${host}:${port}`);
    } catch (err) {
      this.connecting = false;
      this.emit('status', 'error', `Ошибка создания сокета: ${err.message}`);
      this._scheduleReconnect();
      return;
    }

    // Таймаут на установление TCP/WS соединения
    const connectTimeout = setTimeout(() => {
      if (!this.connected && this.ws) {
        this.emit('log', `Таймаут соединения (${host}:${port})`);
        this.emit('status', 'error', 'Таймаут соединения');
        try { this.ws.terminate(); } catch {}
      }
    }, 5000);

    this.ws.on('open', () => {
      clearTimeout(connectTimeout);
      this.connected = true;
      this.emit('log', 'WebSocket открыт, ожидаем Hello');
    });

    this.ws.on('message', (data) => {
      let msg;
      try {
        msg = JSON.parse(data.toString());
      } catch {
        return;
      }
      this._handleMessage(msg, password);
    });

    this.ws.on('close', (code, reason) => {
      clearTimeout(connectTimeout);
      const wasConnected = this.connected;
      this.connected = false;
      this.identified = false;
      this.connecting = false;

      this.pendingRequests.forEach(({ reject }) => reject(new Error('Соединение закрыто')));
      this.pendingRequests.clear();

      this.emit('log', `WebSocket закрыт (код ${code}${reason ? ', ' + reason.toString() : ''})`);

      if (this.manualDisconnect) {
        this.emit('status', 'disconnected');
      } else {
        this.emit('status', 'reconnecting');
        this._scheduleReconnect();
      }
    });

    this.ws.on('error', (err) => {
      clearTimeout(connectTimeout);
      this.connecting = false;
      this.emit('log', `Ошибка WebSocket: ${err.message}`);
      this.emit('status', 'error', err.message);
      // Не вызываем _scheduleReconnect здесь: close придёт следом.
      // Но если close не придёт (редкий случай), подстрахуемся:
      if (!this.connected) this._scheduleReconnect();
    });
  }

  _handleMessage(msg, password) {
    if (msg.op === 0) {
      this.emit('log', 'Получен Hello от OBS');
      const auth = msg.d.authentication;
      let authString = '';
      if (auth) {
        const sha = crypto.createHash('sha256')
          .update(password + auth.salt).digest('base64');
        authString = crypto.createHash('sha256')
          .update(sha + auth.challenge).digest('base64');
      }
      this.ws.send(JSON.stringify({
        op: 1,
        d: { rpcVersion: 1, authentication: authString }
      }));
      return;
    }

    if (msg.op === 2) {
      this.emit('log', 'Получен Identified — подключение установлено');
      this.identified = true;
      this.reconnectAttempts = 0;
      this.emit('status', 'connected');
      this.emit('identified');
      return;
    }

    if (msg.op === 5) {
      this.emit('event', msg.d.eventType, msg.d.eventData);
      return;
    }

    if (msg.op === 7) {
      const { requestId, requestStatus, responseData } = msg.d;
      const pending = this.pendingRequests.get(requestId);
      if (!pending) return;
      this.pendingRequests.delete(requestId);

      if (requestStatus.result) {
        pending.resolve(responseData || {});
      } else {
        const code = requestStatus.code;
        const comment = requestStatus.comment || '';
        if (code === 4009) {
          this.manualDisconnect = true;
          this.emit('status', 'auth-failed', 'Неверный пароль');
        }
        pending.reject(new Error(`OBS ошибка ${code}: ${comment}`));
      }
      return;
    }
  }

  sendRequest(requestType, requestData = {}) {
    if (!this.identified) {
      return Promise.reject(new Error('Нет подключения к OBS'));
    }
    return new Promise((resolve, reject) => {
      const requestId = crypto.randomUUID();
      this.pendingRequests.set(requestId, { resolve, reject });
      this.ws.send(JSON.stringify({
        op: 6,
        d: { requestType, requestId, requestData }
      }));
      setTimeout(() => {
        if (this.pendingRequests.has(requestId)) {
          this.pendingRequests.delete(requestId);
          reject(new Error(`Таймаут запроса ${requestType}`));
        }
      }, 5000);
    });
  }

  disconnect() {
    this.manualDisconnect = true;
    this._cleanup();
    this.emit('status', 'disconnected');
  }

  _cleanup() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.removeAllListeners();
        this.ws.terminate();
      } catch {}
      this.ws = null;
    }
    this.connected = false;
    this.identified = false;
    this.connecting = false;
  }

  _scheduleReconnect() {
    if (this.manualDisconnect) return;
    if (this.reconnectTimer) return;
    const delay = Math.min(500 * Math.pow(2, this.reconnectAttempts), 8000);
    this.reconnectAttempts++;
    this.emit('log', `Переподключение через ${delay} мс`);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this._connect();
    }, delay);
  }
}

module.exports = ObsClient;