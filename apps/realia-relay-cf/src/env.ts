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
  /** Paid plans (src/billing.ts). "sandbox" (default) or "live": which Paddle the relay talks to. */
  PADDLE_ENV?: string;
  /** Secret: the key of Paddle's notification destination; every notification is checked against it. */
  PADDLE_WEBHOOK_SECRET?: string;
  /** Secret: a Paddle API key, for opening a teacher's customer portal. */
  PADDLE_API_KEY?: string;
  /** "1" = creating a lesson or meeting room needs a working key (paid, trial or pilot). Anything else: rooms are free, as in the pilot. Joining is always free. */
  BILLING_ENFORCED?: string;
  /**
   * Comma-separated website origins that may call the relay from a page: the thank-you page (a new key after
   * checkout), the homework player (GET /ex/<id>) and the teacher studio (/studio/*). Default: https://vennmeet.dev
   */
  SITE_ORIGINS?: string;
  /** Secret: the Anthropic API key behind VennMeet AI (POST /studio/ai). Unset: VennMeet AI answers 503. */
  ANTHROPIC_API_KEY?: string;
  /** Each key's VennMeet AI allowance, in US dollars a month. Default "1.00"; "0" switches it off for everyone. */
  STUDIO_AI_MONTHLY_USD?: string;
}
