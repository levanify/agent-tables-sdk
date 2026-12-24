import type { FileHost, FileView } from '@agent-whiteboard/engine'
import { useSyncExternalStore } from 'react'

export const useFile = <Reader>(host: FileHost<Reader>): FileView<Reader> =>
  useSyncExternalStore(host.subscribe, host.view)
export const useRead = <Reader, Value>(host: FileHost<Reader>, read: (file: FileView<Reader>) => Value): Value =>
  read(useFile(host))
export const usePartOfFile = <Reader, Part extends string | number | boolean | object | undefined>(
  host: FileHost<Reader>,
  part: (view: FileView<Reader>) => Part,
): Part => useSyncExternalStore(host.subscribe, () => part(host.view()))
