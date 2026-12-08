import { useSyncExternalStore } from 'react'
import { getInstallSnapshot, getPwaSnapshot, subscribeInstall, subscribePwa } from './store'
import type { InstallState, PwaState } from './state'

export function usePwaState(): PwaState {
  return useSyncExternalStore(subscribePwa, getPwaSnapshot, getPwaSnapshot)
}

export function useInstallState(): InstallState {
  return useSyncExternalStore(subscribeInstall, getInstallSnapshot, getInstallSnapshot)
}
