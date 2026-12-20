import { useSyncExternalStore } from 'react';
import { isLocalSampleHost } from '../lib/bureaus';

const subscribe = () => () => {};
const client = () => isLocalSampleHost(window.location.hostname);
const server = () => false;

export function useLocalSamples() {
  return useSyncExternalStore(subscribe, client, server);
}
