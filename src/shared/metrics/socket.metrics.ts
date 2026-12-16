type SocketAdapterMode = 'uninitialized' | 'memory' | 'mongo-stream' | 'recovering';

type SocketMetricsState = {
  adapterMode: SocketAdapterMode;
  adapterError: string | null;
  activeConnections: number;
  totalConnections: number;
  disconnects: number;
  authFailures: number;
  events: Record<string, number>;
  lastConnectedAt: string | null;
  lastDisconnectedAt: string | null;
  lastAuthFailureAt: string | null;
  updatedAt: string | null;
};

const state: SocketMetricsState = {
  adapterMode: 'uninitialized',
  adapterError: null,
  activeConnections: 0,
  totalConnections: 0,
  disconnects: 0,
  authFailures: 0,
  events: {},
  lastConnectedAt: null,
  lastDisconnectedAt: null,
  lastAuthFailureAt: null,
  updatedAt: null,
};

const touch = () => {
  state.updatedAt = new Date().toISOString();
};

export const setSocketAdapterMetrics = (adapterMode: SocketAdapterMode, error: unknown = null) => {
  state.adapterMode = adapterMode;
  state.adapterError = error instanceof Error ? error.message : error ? String(error) : null;
  touch();
};

export const recordSocketConnection = () => {
  state.activeConnections += 1;
  state.totalConnections += 1;
  state.lastConnectedAt = new Date().toISOString();
  touch();
};

export const recordSocketDisconnect = () => {
  state.activeConnections = Math.max(0, state.activeConnections - 1);
  state.disconnects += 1;
  state.lastDisconnectedAt = new Date().toISOString();
  touch();
};

export const recordSocketAuthFailure = () => {
  state.authFailures += 1;
  state.lastAuthFailureAt = new Date().toISOString();
  touch();
};

export const recordSocketEvent = (eventName: string) => {
  state.events[eventName] = (state.events[eventName] || 0) + 1;
  touch();
};

export const getSocketMetrics = () => ({
  adapterMode: state.adapterMode,
  adapterError: state.adapterError,
  activeConnections: state.activeConnections,
  totalConnections: state.totalConnections,
  disconnects: state.disconnects,
  authFailures: state.authFailures,
  events: { ...state.events },
  lastConnectedAt: state.lastConnectedAt,
  lastDisconnectedAt: state.lastDisconnectedAt,
  lastAuthFailureAt: state.lastAuthFailureAt,
  updatedAt: state.updatedAt,
});
