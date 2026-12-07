import { useEffect, useState } from 'react';
import type { ServerEvent } from './api';

// One WebSocket for the whole app; components subscribe through this bus.
const bus = new EventTarget();
let socket: WebSocket | undefined;
let connected = false;

function connect() {
  const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
  socket = new WebSocket(url);
  socket.onopen = () => setConnected(true);
  socket.onmessage = (e) => bus.dispatchEvent(new CustomEvent('event', { detail: JSON.parse(e.data) }));
  socket.onclose = () => {
    setConnected(false);
    setTimeout(connect, 2000);
  };
}

function setConnected(value: boolean) {
  connected = value;
  bus.dispatchEvent(new CustomEvent('connection', { detail: value }));
}

export function useLiveEvent(handler: (e: ServerEvent) => void) {
  useEffect(() => {
    if (!socket) connect();
    const fn = (e: Event) => handler((e as CustomEvent<ServerEvent>).detail);
    bus.addEventListener('event', fn);
    return () => bus.removeEventListener('event', fn);
  }, [handler]);
}

export function useConnected() {
  const [value, setValue] = useState(connected);
  useEffect(() => {
    if (!socket) connect();
    const fn = (e: Event) => setValue((e as CustomEvent<boolean>).detail);
    bus.addEventListener('connection', fn);
    return () => bus.removeEventListener('connection', fn);
  }, []);
  return value;
}
