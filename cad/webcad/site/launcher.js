// Configuration belongs to the installation and may change between CAD releases.
async function showSimulator() {
  try {
    const response = await fetch("./tools.json?launcher", {cache: "no-store"});
    if (!response.ok) return;
    const {sim} = await response.json();
    if (typeof sim !== "string") return;
    const url = new URL(sim);
    if (!["http:", "https:"].includes(url.protocol) || url.hostname === location.hostname ||
        url.username || url.password || url.pathname !== "/" || url.search || url.hash) return;
    const link = document.getElementById("launch-sim");
    link.href = url.origin;
    link.hidden = false;
  } catch {
    // The launcher remains usable without the optional configuration.
  }
}
if (!document.getElementById("platform-home")?.dataset.app) showSimulator();
