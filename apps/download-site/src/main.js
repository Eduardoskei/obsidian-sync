import "./style.css";

const versionLabel = document.querySelector("#version-label");
const pairingForm = document.querySelector("#pairing-form");
const pairingServerUrl = document.querySelector("#pairing-server-url");
const pairingUsername = document.querySelector("#pairing-username");
const pairingPassword = document.querySelector("#pairing-password");
const pairingSubmit = document.querySelector("#pairing-submit");
const pairingResult = document.querySelector("#pairing-result");
const pairingCode = document.querySelector("#pairing-code");
const pairingExpiry = document.querySelector("#pairing-expiry");
const pairingCopy = document.querySelector("#pairing-copy");
const pairingStatus = document.querySelector("#pairing-status");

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

pairingForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  pairingStatus.textContent = "";
  pairingStatus.dataset.state = "";
  pairingResult.hidden = true;

  let serverUrl;
  try {
    serverUrl = normalizePairingServerUrl(pairingServerUrl.value);
  } catch (error) {
    pairingStatus.textContent = error instanceof Error ? error.message : "Informe uma URL válida para o servidor.";
    return;
  }

  const username = pairingUsername.value;
  const password = pairingPassword.value;
  pairingSubmit.disabled = true;
  pairingSubmit.textContent = "Gerando…";

  try {
    const response = await fetch(`${serverUrl}/v1/admin/pairing-codes`, {
      method: "POST",
      mode: "cors",
      headers: {
        Authorization: `Basic ${encodeBasicCredentials(username, password)}`,
      },
    });

    if (!response.ok) {
      if (response.status === 401) throw new Error("Usuário ou senha administrativos inválidos.");
      throw new Error(`O servidor respondeu com HTTP ${response.status}.`);
    }

    const result = await response.json();
    if (typeof result.code !== "string" || typeof result.expiresAt !== "string") {
      throw new Error("O servidor retornou uma resposta inválida.");
    }

    pairingCode.textContent = result.code;
    pairingExpiry.textContent = `Expira às ${new Date(result.expiresAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.`;
    pairingResult.hidden = false;
    pairingStatus.textContent = "Código criado. Insira-o na configuração do plugin.";
    pairingStatus.dataset.state = "success";
  } catch (error) {
    pairingStatus.textContent = error instanceof Error
      ? `${error.message} Confira a URL, a conexão e as configurações de CORS do servidor.`
      : "Não foi possível gerar o código. Confira o servidor e tente novamente.";
    pairingStatus.dataset.state = "error";
  } finally {
    pairingPassword.value = "";
    pairingSubmit.disabled = false;
    pairingSubmit.innerHTML = 'Gerar código <span aria-hidden="true">↗</span>';
  }
});

pairingCopy?.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(pairingCode.textContent ?? "");
    pairingStatus.textContent = "Código copiado.";
    pairingStatus.dataset.state = "success";
  } catch {
    pairingStatus.textContent = "Não foi possível copiar automaticamente. Selecione e copie o código acima.";
    pairingStatus.dataset.state = "error";
  }
});

function normalizePairingServerUrl(value) {
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error("Informe a URL completa do seu servidor.");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error("A URL precisa usar HTTPS ou HTTP local.");
  }
  const host = url.hostname.toLowerCase();
  const loopback = host === "localhost" || host.endsWith(".localhost") || host === "[::1]" || /^127(?:\.\d{1,3}){3}$/.test(host);
  if (url.protocol === "http:" && !loopback) {
    throw new Error("Use HTTPS para servidores remotos. HTTP só é aceito para localhost.");
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error("A URL não pode conter credenciais, parâmetros de consulta ou fragmentos.");
  }
  return url.toString().replace(/\/+$/, "");
}

function encodeBasicCredentials(username, password) {
  const bytes = new TextEncoder().encode(`${username}:${password}`);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
