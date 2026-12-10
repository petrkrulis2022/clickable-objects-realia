// The VennMeet website. Every request reaches this Worker before the static files (run_worker_first), so the
// rules below hold for every page, image and demo in ../../site.

const APEX = "vennmeet.dev";

const HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  // The demos are framed by the site itself, never by anyone else.
  "X-Frame-Options": "SAMEORIGIN",
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // One address: https://vennmeet.dev. (Local `wrangler dev` runs on localhost and is left alone.)
    if (url.hostname === `www.${APEX}` || (url.hostname === APEX && url.protocol === "http:")) {
      url.hostname = APEX;
      url.protocol = "https:";
      return Response.redirect(url.toString(), 301);
    }

    const res = await env.ASSETS.fetch(request);
    const out = new Response(res.body, res);
    for (const [name, value] of Object.entries(HEADERS)) out.headers.set(name, value);
    // The student page is a link the teacher sends, not something to find in a search engine.
    if (url.pathname === "/join" || url.pathname.startsWith("/join/")) out.headers.set("X-Robots-Tag", "noindex");
    return out;
  },
};
