{
  // Paid plans (Paddle, the merchant of record). The pricing page opens Paddle's checkout; when it completes, the
  // thank-you page asks the relay for the teacher's new key, which the relay hands out once.
  //
  // The client-side tokens and the price ids are public by design (they only open a checkout). Both accounts are
  // filled in once; going live is one word: ENV = "live" (with PADDLE_ENV = "live" on the relay, deploy/README.md).
  const ENV = "sandbox";
  const ACCOUNTS = {
    // Paddle sandbox: test cards, no real money. Token from Developer tools → Authentication → Client-side tokens.
    sandbox: { token: "", prices: { monthly: "", yearly: "" } }, // test_… and pri_… (deploy/paddle-setup.mjs prints the ids)
    // The live account (the company's), once Paddle has approved vennmeet.dev.
    live: { token: "", prices: { monthly: "", yearly: "" } }, // live_… and pri_…
  };
  const PADDLE = { env: ENV, ...ACCOUNTS[ENV] };
  const RELAY = "https://relay.vennmeet.dev";

  const lang = () => (document.documentElement.dataset.lang === "en" ? "en" : "cs");
  const say = (el, cs, en) => { if (el) el.innerHTML = `<span class="cs">${cs}</span><span class="en">${en}</span>`; };

  // ---------- the pricing page ----------
  // It is also Paddle's default payment link: Paddle's emails bring customers here with ?_ptxn=… to pay an open
  // invoice or change their card, and Paddle.js opens that checkout by itself. Those customers already have a key,
  // so finishing that checkout stays on this page instead of going to the thank-you page.
  const planButtons = document.querySelectorAll("[data-plan]");
  if (planButtons.length) {
    const status = document.getElementById("checkout-status");
    const existing = new URLSearchParams(location.search).has("_ptxn");
    const ready = !!(window.Paddle && PADDLE.token && PADDLE.prices.monthly && PADDLE.prices.yearly);
    // Paddle Checkout has no Czech: English pages ask for English, Czech ones leave it to the browser.
    const settings = () => Object.assign({ displayMode: "overlay", theme: "light", allowLogout: true }, lang() === "en" ? { locale: "en" } : {});
    if (ready) {
      if (PADDLE.env === "sandbox") window.Paddle.Environment.set("sandbox");
      window.Paddle.Initialize({
        token: PADDLE.token,
        checkout: { settings: settings() },
        eventCallback: (e) => {
          if (e.name !== "checkout.completed" || !e.data || !e.data.transaction_id) return;
          if (existing) {
            history.replaceState(null, "", location.pathname + location.hash);
            return say(status, "Hotovo, děkujeme. Váš plán pokračuje a klíč zůstává stejný.", "Done, thank you. Your plan carries on and your key stays the same.");
          }
          // The thank-you page takes it from here; Paddle's own window closes with the page change.
          location.href = `../thanks/?txn=${encodeURIComponent(e.data.transaction_id)}#${lang()}`;
        },
      });
    } else if (existing) {
      say(status, "Platbu teď nejde otevřít. Napište prosím na contact@vennmeet.dev.", "The payment can't be opened right now. Please write to contact@vennmeet.dev.");
    }
    planButtons.forEach((btn) => btn.addEventListener("click", () => {
      if (!ready) return say(status, "Platby se právě připravují. Zkuste to prosím později, nebo napište na contact@vennmeet.dev.", "Payments are being set up. Please try again later, or write to contact@vennmeet.dev.");
      window.Paddle.Checkout.open({
        items: [{ priceId: PADDLE.prices[btn.dataset.plan], quantity: 1 }],
        settings: settings(),
      });
    }));
  }

  // ---------- the thank-you page ----------
  const keyBox = document.getElementById("t-key");
  if (keyBox) {
    const status = document.getElementById("t-status");
    const show = (id) => { const el = document.getElementById(id); if (el) el.style.display = ""; };
    const txn = new URLSearchParams(location.search).get("txn");
    if (!txn) {
      status.style.display = "none";
      show("t-none");
    } else {
      const started = Date.now();
      const ask = async () => {
        let res;
        try {
          res = await fetch(`${RELAY}/billing/claim`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ transaction_id: txn }) });
        } catch {
          res = null;
        }
        if (res && res.status === 200) {
          const { key } = await res.json();
          // The address no longer needs the order: drop it, so the page can't be reloaded into asking again.
          history.replaceState(null, "", location.pathname + location.hash);
          document.getElementById("t-keyval").value = key;
          say(status, "Tady je váš klíč.", "Here is your key.");
          show("t-key");
          return;
        }
        if (res && res.status === 410) {
          status.style.display = "none";
          return show("t-gone");
        }
        // 202 (Paddle's notification isn't here yet) or no answer: ask again for a minute and a half.
        if (Date.now() - started < 90_000) return void setTimeout(ask, 2000);
        status.style.display = "none";
        show("t-help");
      };
      void ask();
    }
    document.getElementById("t-copy")?.addEventListener("click", (e) => {
      const input = document.getElementById("t-keyval");
      const btn = e.currentTarget;
      navigator.clipboard.writeText(input.value).then(() => {
        say(btn, "Zkopírováno", "Copied");
      }).catch(() => input.select());
    });
  }
}
