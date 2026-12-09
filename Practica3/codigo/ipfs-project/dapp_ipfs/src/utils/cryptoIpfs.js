/**
 * Módulo de Privacidad RGPD y Metadatos Estructurados IPFS (Nivel 2)
 * - Cifrado híbrido en el lado del cliente usando la Web Crypto API nativa del navegador:
 *   1) Cifrado simétrico del archivo binario del ticket con AES-256-GCM (IV aleatorio de 96 bits).
 *   2) Cifrado asimétrico de la clave AES-256 con la clave pública RSA-OAEP (2048 bits, SHA-256) del Notario.
 * - Empaquetado en envoltorio JSON estructurado (estilo ERC-721) apuntando al fileCid cifrado.
 */

const NOTARY_PRIVKEY_STORAGE_KEY = "promoescrow_notary_rsa_privkey_jwk";
const NOTARY_PUBKEY_STORAGE_KEY = "promoescrow_notary_rsa_pubkey_spki";

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return window.btoa(binary);
}

function base64ToArrayBuffer(base64) {
  const binary = window.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

/**
 * Genera un par de claves RSA-OAEP (2048 bits) para el Notario Auditor,
 * guarda la clave privada en localStorage y devuelve la clave pública en Base64 (SPKI)
 * lista para publicarse on-chain con setNotaryPublicKey().
 */
export async function generateNotaryKeyPair() {
  const keyPair = await window.crypto.subtle.generateKey(
    {
      name: "RSA-OAEP",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["encrypt", "decrypt"]
  );

  const exportedPub = await window.crypto.subtle.exportKey(
    "spki",
    keyPair.publicKey
  );
  const exportedPriv = await window.crypto.subtle.exportKey(
    "jwk",
    keyPair.privateKey
  );

  const pubKeyBase64 = arrayBufferToBase64(exportedPub);
  localStorage.setItem(NOTARY_PRIVKEY_STORAGE_KEY, JSON.stringify(exportedPriv));
  localStorage.setItem(NOTARY_PUBKEY_STORAGE_KEY, pubKeyBase64);

  return { pubKeyBase64, privKeyJwk: exportedPriv };
}

export function hasLocalNotaryPrivateKey() {
  return Boolean(localStorage.getItem(NOTARY_PRIVKEY_STORAGE_KEY));
}

/**
 * Cifra un archivo de ticket en el cliente con AES-256-GCM y protege la clave simétrica
 * con la clave pública RSA-OAEP del Notario (leída desde el Smart Contract).
 */
export async function encryptTicketForNotary(fileArrayBuffer, notaryPubKeyBase64) {
  if (!notaryPubKeyBase64 || notaryPubKeyBase64.trim().length < 20) {
    throw new Error(
      "El Notario aún no ha publicado su clave pública RSA-OAEP en el Smart Contract."
    );
  }

  // 1. Generar clave simétrica aleatoria AES-256-GCM e IV de 12 bytes
  const aesKey = await window.crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    true,
    ["encrypt", "decrypt"]
  );
  const iv = window.crypto.getRandomValues(new Uint8Array(12));

  // 2. Cifrar el contenido del ticket
  const encryptedFileBuffer = await window.crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    aesKey,
    fileArrayBuffer
  );

  // 3. Exportar clave AES y cifrarla con la clave pública RSA-OAEP del Notario
  const rawAesKey = await window.crypto.subtle.exportKey("raw", aesKey);
  const notaryPublicKey = await window.crypto.subtle.importKey(
    "spki",
    base64ToArrayBuffer(notaryPubKeyBase64.trim()),
    { name: "RSA-OAEP", hash: "SHA-256" },
    false,
    ["encrypt"]
  );

  const encryptedAesKeyBuffer = await window.crypto.subtle.encrypt(
    { name: "RSA-OAEP" },
    notaryPublicKey,
    rawAesKey
  );

  return {
    encryptedBytes: new Uint8Array(encryptedFileBuffer),
    ivBase64: arrayBufferToBase64(iv.buffer),
    encryptedAesKeyBase64: arrayBufferToBase64(encryptedAesKeyBuffer),
  };
}

/**
 * Construye el envoltorio JSON estructurado (estilo ERC-721) para subir a IPFS.
 */
export function buildTicketMetadataEnvelope({
  campaignCodeHash,
  customerAddress,
  fileName,
  mimeType,
  fileCid,
  ivBase64,
  encryptedAesKeyBase64,
}) {
  return {
    schema: "PromoEscrowTicketMetadata/v1",
    name: `Ticket Promocional Cifrado (${fileName})`,
    description:
      "Evidencia de compra cifrada en cliente (AES-256-GCM + RSA-OAEP) para cumplimiento RGPD y auditoría notarial.",
    timestamp: new Date().toISOString(),
    issuerRole: "CUSTOMER",
    customerAddress,
    campaignCodeHash,
    fileName,
    mimeType: mimeType || "application/octet-stream",
    fileCid,
    encryption: {
      algorithm: "AES-256-GCM",
      keyWrap: "RSA-OAEP-2048-SHA256",
      iv: ivBase64,
      encryptedKey: encryptedAesKeyBase64,
    },
  };
}

/**
 * Descifra en el navegador del Notario un ticket a partir de su metadataCid en IPFS.
 */
export async function decryptTicketAsNotary(metadataCid, gatewayBaseUrl) {
  const privKeyStr = localStorage.getItem(NOTARY_PRIVKEY_STORAGE_KEY);
  if (!privKeyStr) {
    throw new Error(
      "No se encontró la clave privada RSA del Notario en este navegador. Genera/publica el par de claves primero."
    );
  }

  // 1. Descargar el JSON de metadatos desde el Gateway IPFS
  const metaResp = await fetch(`${gatewayBaseUrl}/${metadataCid}`);
  if (!metaResp.ok) {
    throw new Error(`No se pudo descargar el JSON de metadatos (${metadataCid})`);
  }
  const metadata = await metaResp.json();
  if (!metadata.fileCid || !metadata.encryption) {
    throw new Error("El CID indicado no contiene un envoltorio JSON cifrado válido.");
  }

  // 2. Importar la clave privada RSA-OAEP del Notario y descifrar la clave simétrica AES
  const privKey = await window.crypto.subtle.importKey(
    "jwk",
    JSON.parse(privKeyStr),
    { name: "RSA-OAEP", hash: "SHA-256" },
    false,
    ["decrypt"]
  );

  const rawAesKey = await window.crypto.subtle.decrypt(
    { name: "RSA-OAEP" },
    privKey,
    base64ToArrayBuffer(metadata.encryption.encryptedKey)
  );

  const aesKey = await window.crypto.subtle.importKey(
    "raw",
    rawAesKey,
    { name: "AES-GCM" },
    false,
    ["decrypt"]
  );

  // 3. Descargar el archivo cifrado (fileCid) y descifrarlo con AES-256-GCM
  const fileResp = await fetch(`${gatewayBaseUrl}/${metadata.fileCid}`);
  if (!fileResp.ok) {
    throw new Error(`No se pudo descargar el archivo cifrado (${metadata.fileCid})`);
  }
  const encryptedBytes = await fileResp.arrayBuffer();

  const decryptedBuffer = await window.crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: new Uint8Array(base64ToArrayBuffer(metadata.encryption.iv)),
    },
    aesKey,
    encryptedBytes
  );

  const blob = new Blob([decryptedBuffer], {
    type: metadata.mimeType || "application/octet-stream",
  });
  const downloadUrl = URL.createObjectURL(blob);

  let textPreview = "";
  if (
    (metadata.mimeType && metadata.mimeType.startsWith("text/")) ||
    (metadata.fileName && metadata.fileName.toLowerCase().endsWith(".txt"))
  ) {
    textPreview = new TextDecoder().decode(decryptedBuffer);
  }

  return {
    metadata,
    downloadUrl,
    textPreview,
  };
}
