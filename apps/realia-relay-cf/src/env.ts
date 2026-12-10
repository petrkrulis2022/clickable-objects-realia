export interface Env {
  ROOM: DurableObjectNamespace;
  PACKS: R2Bucket;
  /** Comma-separated browser origins that may open a socket. Default: https://meet.google.com */
  ALLOWED_ORIGINS?: string;
  /** If set, saving a lesson needs it in the x-upload-key header. Set it: the relay is on the internet. */
  UPLOAD_KEY?: string;
  /** Where this relay is reached from outside, for the links it logs. */
  PUBLIC_URL?: string;
}
