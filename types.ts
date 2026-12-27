export type RequestKind = "edit" | "ask";

export interface ProofRequest {
  filePath: string;
  lineNumber: number;
  column: number;
  kind: RequestKind;
  text: string;
  notes: string[];
  eligible: boolean;
}

export interface TrackedRequest extends ProofRequest {
  id: number;
}

export interface FSWatcherLike {
  close(): Promise<void>;
  on(event: "add" | "change" | "unlink", listener: (path: string) => void): this;
  on(event: "ready", listener: () => void): this;
  on(event: "error", listener: (error: unknown) => void): this;
}
