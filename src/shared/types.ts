export type TorrentState =
  | 'queued'
  | 'checking'
  | 'fetching'
  | 'downloading'
  | 'finished'
  | 'seeding'
  | 'allocating'
  | 'paused'
  | 'error'

export type BridgeStatus = 'starting' | 'ready' | 'restarting' | 'stopped' | 'failed'

export interface TorrentTask {
  id: string
  name: string
  state: TorrentState
  progress: number
  total: number
  done: number
  download_rate: number
  upload_rate: number
  downloaded: number
  uploaded: number
  eta: number | null
  ratio: number
  num_peers: number
  num_seeds: number
  swarm_seeds: number
  swarm_peers: number
  paused: boolean
  completed: boolean
  has_metadata: boolean
  save_path: string
  added_at: number
  error: string | null
}

export interface EngineStats {
  download_rate: number
  upload_rate: number
  payload_download_rate: number
  payload_upload_rate: number
  dht_nodes: number
  num_peers: number
  num_torrents: number
  active_torrents: number
  seeding_torrents: number
  downloaded_total: number
  uploaded_total: number
  listen_port: number
  uptime: number
}

export interface TideSettings {
  download_dir: string
  download_limit_kb: number
  upload_limit_kb: number
}

export interface EngineInfo {
  version: string
  libtorrent: string
}

export interface TideSnapshot {
  torrents: TorrentTask[]
  stats: EngineStats
  settings: TideSettings
  meta: {
    version: string
    libtorrent: string
    data_dir: string
  }
}

export interface EngineEnvelope {
  status: BridgeStatus
  error: string | null
  engine: EngineInfo | null
  snapshot: TideSnapshot | null
}

export interface BackendEvent {
  type: 'state' | 'status'
  envelope: EngineEnvelope
}

export interface TorrentFileEntry {
  path: string
  size: number
  done: number
}

export interface TorrentFiles {
  id: string
  has_metadata: boolean
  files: TorrentFileEntry[]
}

export interface AddTorrentResult {
  id: string
  name: string
}

export interface ControlResult {
  id: string
  paused: boolean
}

export interface RecheckResult {
  id: string
}

export interface RemovedResult {
  removed: string
}

export interface IpcError {
  code: string
  message: string
}

export type IpcResult<T> = { ok: true; value: T } | { ok: false; error: IpcError }
