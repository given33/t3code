export interface MagpieHostPermissions {
  readonly readOnly: boolean;
  readonly actions: boolean;
  readonly terminal: boolean;
}
export interface MagpieHostInitialProps {
  readonly pairedHosts?: ReadonlyArray<MagpieHostInitialProps>;
  readonly embeddedMode: "magpie-omni";
  readonly hostId: string;
  readonly environmentId: string;
  readonly hostLabel: string;
  readonly httpBaseUrl: string;
  readonly wsUrl: string;
  readonly generation: number;
  readonly permissions: MagpieHostPermissions;
  readonly initialThreadId?: string;
  readonly bottomTabInset: number;
  readonly colorScheme?: "light" | "dark";
}
export interface MagpieSessionHandle {
  readonly hostId: string;
  readonly generation: number;
}
export interface MagpieBridgeFetchRequest extends MagpieSessionHandle {
  readonly requestId: string;
  readonly url: string;
  readonly method: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly bodyBase64?: string;
  readonly timeoutMs?: number;
}
export interface MagpieBridgeFetchResponse extends MagpieSessionHandle {
  readonly requestId: string;
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly bodyBase64: string;
  readonly bodyText?: string;
}
export interface MagpieBridgeDownloadRequest extends MagpieSessionHandle {
  readonly requestId: string;
  readonly url: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly suggestedFilename?: string;
  readonly cacheKey?: string;
}
export interface MagpieBridgeDownloadResponse extends MagpieSessionHandle {
  readonly requestId: string;
  readonly fileUri: string;
  readonly mimeType?: string;
  readonly byteLength: number;
}
export interface MagpieBridgeUploadRequest extends MagpieSessionHandle {
  readonly requestId: string;
  readonly url: string;
  readonly method?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly fileUri: string;
  readonly mimeType?: string;
}
export interface MagpieBridgeWSRequest extends MagpieSessionHandle {
  readonly socketId: string;
  readonly wsUrl: string;
  readonly protocols?: readonly string[];
}
export interface MagpieBridgeSocketEvent extends MagpieSessionHandle {
  readonly socketId: string;
}
export interface MagpieDictationRequest extends MagpieSessionHandle {
  readonly environmentId: string;
  readonly requestId: string;
  readonly locale?: string;
}
export interface MagpieBridgeDictationEvent extends MagpieSessionHandle {
  readonly requestId: string;
  readonly type: "recording" | "level" | "partial" | "final" | "error" | "permissionReady";
  readonly text?: string;
  readonly level?: number;
  readonly code?: string;
}
export interface FileTransferProgress {
  readonly bytesTransferred: number;
  readonly totalBytes: number;
  readonly bytesPerSecond: number;
}
export interface MagpieBridgeEvents {
  readonly transferProgress: MagpieSessionHandle &
    FileTransferProgress & {
      readonly requestId: string;
      readonly direction: "upload" | "download";
    };
  readonly hostStateChanged: MagpieHostInitialProps | null;
  readonly collapseSessionSidebar: Record<string, never>;
  readonly wsOpen: MagpieBridgeSocketEvent;
  readonly wsMessage: MagpieBridgeSocketEvent & {
    readonly data: string;
    readonly isBinary: boolean;
  };
  readonly wsClose: MagpieBridgeSocketEvent & { readonly code: number; readonly reason?: string };
  readonly wsError: MagpieBridgeSocketEvent & { readonly code: string };
  readonly dictationEvent: MagpieBridgeDictationEvent;
}
export interface MagpieOmniBridge {
  updateTaskActivity?(
    input: MagpieSessionHandle & {
      readonly environmentId: string;
      readonly threadId: string;
      readonly runId: string;
      readonly title: string;
      readonly detail: string;
      readonly model: string;
      readonly startedAtMs: number;
      readonly completed: number;
      readonly total: number;
      readonly phase: "running" | "completed" | "failed" | "waiting" | "cancelled";
      readonly syncLost?: boolean;
      readonly endedAtMs?: number;
    },
  ): Promise<void>;
  setVoiceOverlayVisible?(visible: boolean): Promise<void>;
  setSessionSidebarEdge?(edge: number): Promise<void>;
  setSessionWebPanelVisible?(visible: boolean): Promise<void>;
  getCachedMedia?(request: MagpieSessionHandle & { readonly cacheKey: string }): Promise<{
    readonly fileUri: string;
    readonly mimeType?: string;
    readonly byteLength: number;
  } | null>;
  prepareWebSurface(request: {
    readonly hostId: string;
    readonly generation: number;
    readonly routePath: string;
  }): Promise<{ readonly url: string }>;
  getHostState(): Promise<MagpieHostInitialProps | null>;
  fetch(request: MagpieBridgeFetchRequest): Promise<MagpieBridgeFetchResponse>;
  cancelFetch(requestId: string): Promise<void>;
  downloadToTempFile(request: MagpieBridgeDownloadRequest): Promise<MagpieBridgeDownloadResponse>;
  uploadFromFile(request: MagpieBridgeUploadRequest): Promise<MagpieBridgeFetchResponse>;
  wsOpen(request: MagpieBridgeWSRequest): Promise<void>;
  wsSend(socketId: string, data: string, isBinary: boolean): Promise<void>;
  wsClose(socketId: string, code?: number, reason?: string): Promise<void>;
  dictationStart(request: MagpieDictationRequest): Promise<void>;
  dictationStop(request: MagpieDictationRequest): Promise<void>;
  dictationCancel(request: MagpieDictationRequest): Promise<void>;
  notifyRouteChanged(
    request: MagpieSessionHandle & { readonly threadId: string; readonly route: string },
  ): Promise<void>;
  notifyFirstPaint(request: MagpieSessionHandle): Promise<void>;
  requestHostAction(request: {
    readonly kind: "openPairing" | "retryConnection" | "openHostSettings" | "handoff";
  }): Promise<void>;
  addListener<K extends keyof MagpieBridgeEvents>(
    event: K,
    listener: (payload: MagpieBridgeEvents[K]) => void,
  ): { remove(): void };
}

export interface MagpieNativeRequestInit extends RequestInit {
  readonly magpieNativeSession?: MagpieSessionHandle;
}
