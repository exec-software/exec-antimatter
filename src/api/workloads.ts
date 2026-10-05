export interface WorkloadFile { path: string; size: number; sha256: string; }
export interface Workload {
  id: string;
  name: string;
  description: string;
  engine: string;
  hardware: string;
  evidence: string;
  evidenceRefs: string[];
  repoId: string;
  revision: string;
  variantKey: string;
  quantization: string;
  files: WorkloadFile[];
  contextTokens: number;
  maxOutputTokens: number;
  maxToolCallsPerMessage: number;
  /** Optional RPC peers are supplied by the person, never copied from a developer's LAN. */
  requiresPeers: boolean;
}

export interface WorkloadView extends Workload {
  bytes: number;
  deployment?: { sourceId: string; modelId: string; peers: string[] };
  download: null | {
    id: string;
    state: 'queued' | 'downloading' | 'paused' | 'failed' | 'ready';
    bytesDone: number;
    error: string | null;
    path: string | null;
  };
}

export interface WorkloadsAPI {
  list(): Promise<WorkloadView[]>;
  download(id: string): Promise<WorkloadView[]>;
  configure(id: string, peers: string[]): Promise<WorkloadView[]>;
}
