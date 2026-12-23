import "./style.css";

const versionLabel = document.querySelector("#version-label");

fetch(`${import.meta.env.BASE_URL}version.json`, { cache: "no-store" })
  .then((response) => {
    if (!response.ok) throw new Error("Version metadata unavailable");
    return response.json();
  })
  .then(({ version }) => {
    if (version && versionLabel) versionLabel.textContent = `Versão ${version}`;
  })
  .catch(() => {
    // Keep the generic label when the page is previewed without generated metadata.
  });
