{
  // The links to the Chrome Web Store. Replace the two placeholders with the real listing addresses; the red banner then disappears by itself.
  const STORE = {
    shared: "https://chromewebstore.google.com/detail/PLACEHOLDER-shared-layer-listing",
    plan: "https://chromewebstore.google.com/detail/PLACEHOLDER-plan-panel-listing",
  };
  const STUDENT_URL = "https://vennmeet.dev/join";
  const root = document.documentElement;

  document.querySelectorAll("[data-store]").forEach((a) => { a.href = STORE[a.dataset.store] || "#"; a.target = "_blank"; a.rel = "noopener"; });
  const used = [...document.querySelectorAll("[data-store]")].some((a) => a.href.includes("PLACEHOLDER"));
  document.getElementById("placeholder-banner")?.classList.toggle("on", used);

  document.querySelectorAll("[data-student-url]").forEach((el) => { el.value = STUDENT_URL; });
  document.querySelectorAll("[data-copy]").forEach((b) => b.addEventListener("click", () => {
    const label = b.innerHTML;
    navigator.clipboard.writeText(STUDENT_URL).then(() => {
      b.innerHTML = '<span class="cs">Zkopírováno</span><span class="en">Copied</span>';
      setTimeout(() => { b.innerHTML = label; }, 1800);
    }).catch(() => { const i = b.parentElement.querySelector("input"); if (i) i.select(); });
  }));

  document.querySelectorAll(".lang button").forEach((b) => b.addEventListener("click", () => {
    const l = b.dataset.l;
    root.dataset.lang = l; root.lang = l;
    try { localStorage.setItem("vm-lang", l); } catch (e) {}
  }));

  // A screenshot: show the real file if it is there, otherwise leave the marked placeholder.
  document.querySelectorAll("figure.shot img").forEach((img) => {
    const show = () => { img.closest(".frame").querySelector(".ph")?.remove(); img.hidden = false; };
    img.addEventListener("load", show);
    if (img.complete && img.naturalWidth) show();
  });
}
