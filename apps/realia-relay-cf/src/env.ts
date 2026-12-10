export interface Env {
  /** Realia lesson rooms, one per code. */
  ROOM: DurableObjectNamespace;
  /** VennMeet shared layers, one per code. */
  SHARED: DurableObjectNamespace;
  PACKS: R2Bucket;
  /** Comma-separated browser origins that may open a Realia lesson room. Default: https://meet.google.com */
  ALLOWED_ORIGINS?: string;
  /** Comma-separated browser origins that may open a VennMeet shared layer. Default: Meet, Zoom (web) and Teams. */
  SHARED_ALLOWED_ORIGINS?: string;
  /** If set, saving a lesson needs it in the x-upload-key header. Set it: the relay is on the internet. */
  UPLOAD_KEY?: string;
  /** Days a saved lesson or a lesson report may go untouched before the daily job deletes it. Default 365. */
  RETENTION_DAYS?: string;
  /** Where this relay is reached from outside, for the links it logs. */
  PUBLIC_URL?: string;
}
