// Main-world content script. Wraps getDisplayMedia so the extension's own (isolated) world,
// which cannot see the page's calls to it, learns when a screen share starts and ends — and
// the teacher's answer key steps out of the way. Reports only; it never changes what is shared.
const MARKER = "realia-share-watcher";

function post(type: "share-start" | "share-end") {
  window.postMessage({ source: MARKER, type }, "*");
}

const original = navigator.mediaDevices.getDisplayMedia.bind(navigator.mediaDevices);

navigator.mediaDevices.getDisplayMedia = async function (...args) {
  const stream = await original(...args);
  post("share-start");
  const tracks = stream.getTracks();
  let ended = 0;
  const onEnded = () => {
    ended += 1;
    if (ended >= tracks.length) post("share-end");
  };
  for (const track of tracks) track.addEventListener("ended", onEnded, { once: true });
  return stream;
};
