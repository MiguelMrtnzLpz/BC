require("dotenv").config();
const fs = require("fs");
const path = require("path");
const { ethers } = require("ethers");

const RPC_URL =
  process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com";
const CONTRACT_ADDRESS = process.env.CONTRACT_ADDRESS;
const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID;

if (!CONTRACT_ADDRESS || !ethers.utils.isAddress(CONTRACT_ADDRESS)) {
  console.error(
    "❌ Configura una dirección válida en CONTRACT_ADDRESS dentro de .env"
  );
  process.exit(1);
}

const abiPath = path.resolve(__dirname, "..", "IpfsStorage.json");
const contractAbi = JSON.parse(fs.readFileSync(abiPath, "utf8"));

const TIER_LABELS = ["Bronce (0)", "Plata (1)", "Oro (2)"];

async function sendTelegramAlert(message) {
  const timestamp = new Date().toLocaleString("es-ES");
  console.log(`\n[${timestamp}] ALERTA DETECTADA:\n${message}\n`);

  if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) {
    console.log(
      "ℹ️ Modo consola (sin TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID en .env)."
    );
    return;
  }

  try {
    const url = `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`;
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: TELEGRAM_CHAT_ID,
        text: message,
        parse_mode: "HTML",
      }),
    });

    if (!response.ok) {
      const errText = await response.text();
      console.error("⚠️ Error enviando mensaje a Telegram:", errText);
    } else {
      console.log("✅ Alerta enviada correctamente a Telegram.");
    }
  } catch (err) {
    console.error("⚠️ Fallo de red al contactar con Telegram:", err.message);
  }
}

async function main() {
  const provider = new ethers.providers.JsonRpcProvider(RPC_URL);
  const network = await provider.getNetwork();
  const contract = new ethers.Contract(CONTRACT_ADDRESS, contractAbi, provider);

  console.log("====================================================");
  console.log("🤖 Monitor PromoEscrowLoyaltyIPFS (Niveles 1 y 2)");
  console.log(`🌐 Red: ${network.name} (chainId: ${network.chainId})`);
  console.log(`📜 Contrato: ${CONTRACT_ADDRESS}`);
  console.log(
    `📲 Telegram: ${
      TELEGRAM_BOT_TOKEN && TELEGRAM_CHAT_ID
        ? "Conectado"
        : "Solo consola (configura .env para activar envío)"
    }`
  );
  console.log("====================================================\n");

  contract.on("BrandAuthorizationChanged", (brand, authorized) => {
    sendTelegramAlert(
      `🏪 <b>Cambio de Autorización de Marca</b>\n• Marca: <code>${brand}</code>\n• Estado: <b>${
        authorized ? "AUTORIZADA ✅" : "REVOCADA 🚫"
      }</b>`
    );
  });

  contract.on("PosTerminalAuthorizationChanged", (posTerminal, authorized) => {
    sendTelegramAlert(
      `🧾 <b>Cambio de Autorización de TPV (Caja)</b>\n• TPV: <code>${posTerminal}</code>\n• Estado: <b>${
        authorized ? "AUTORIZADO ✅" : "REVOCADO 🚫"
      }</b>`
    );
  });

  contract.on("NotaryPublicKeyUpdated", (notaryAddr) => {
    sendTelegramAlert(
      `🔐 <b>Clave Pública RSA-OAEP del Notario Actualizada</b>\n• Notario: <code>${notaryAddr}</code>\n• Cifrado RGPD de tickets listo.`
    );
  });

  contract.on("EscrowDeposited", (brand, amount) => {
    sendTelegramAlert(
      `🏦 <b>Nuevo Depósito en Escrow</b>\n• Marca: <code>${brand}</code>\n• Importe: <b>${ethers.utils.formatEther(
        amount
      )} ETH</b>`
    );
  });

  contract.on(
    "CodeRegistered",
    (codeHash, brand, amount, tierRequired, expirationTimestamp, cidActaIPFS) => {
      const expDate = new Date(Number(expirationTimestamp) * 1000).toLocaleString("es-ES");
      sendTelegramAlert(
        `⚖️ <b>Nuevo Código Registrado por Notario</b>\n• Hash: <code>${codeHash.slice(
          0,
          18
        )}...</code>\n• Marca: <code>${brand}</code>\n• Premio: <b>${ethers.utils.formatEther(
          amount
        )} ETH</b> (Tier mín: ${TIER_LABELS[tierRequired] || tierRequired})\n• Caduca: <b>${expDate}</b>\n• Acta IPFS: <code>${cidActaIPFS}</code>`
      );
    }
  );

  contract.on("ClaimCommitted", (customer, blindCommit, blockNumber) => {
    sendTelegramAlert(
      `🛡️ <b>Commit Anti Front-Running Registrado</b>\n• Cliente: <code>${customer}</code>\n• Bloque: <b>#${Number(
        blockNumber
      )}</b>\n• Blind Commit: <code>${blindCommit.slice(0, 18)}...</code>`
    );
  });

  contract.on(
    "RewardClaimed",
    (winner, codeHash, amount, newTier, posTerminal, cidTicketIPFS) => {
      sendTelegramAlert(
        `🎉 <b>¡Premio Canjeado y Verificado por TPV!</b>\n• Ganador: <code>${winner}</code>\n• Premio: <b>${ethers.utils.formatEther(
          amount
        )} ETH</b>\n• Nuevo Tier: <b>${TIER_LABELS[newTier] || newTier}</b>\n• TPV Firmante: <code>${posTerminal}</code>\n• JSON Ticket IPFS: <code>${cidTicketIPFS}</code>`
      );
    }
  );

  contract.on("ExpiredFundsReclaimed", (brand, totalAmount, codesCount) => {
    sendTelegramAlert(
      `⏳ <b>Fondos de Campaña Caducada Recuperados</b>\n• Marca: <code>${brand}</code>\n• Códigos expirados: <b>${Number(
        codesCount
      )}</b>\n• Total devuelto: <b>${ethers.utils.formatEther(totalAmount)} ETH</b>`
    );
  });

  contract.on(
    "FraudFlagged",
    (codeHash, offender, cidTicketIPFS, newPoints, newTier) => {
      sendTelegramAlert(
        `🚨 <b>ALERTA DE FRAUDE DETECTADO POR NOTARIO</b>\n• Cuenta sancionada (Blacklist): <code>${offender}</code>\n• Código: <code>${codeHash.slice(
          0,
          18
        )}...</code>\n• Ticket JSON IPFS: <code>${cidTicketIPFS}</code>\n• Puntos tras penalización: <b>${Number(
          newPoints
        )} pts</b> | Tier: <b>${TIER_LABELS[newTier] || newTier}</b>`
      );
    }
  );

  contract.on(
    "CampaignRegistered",
    (
      campaignId,
      brand,
      merkleRoot,
      rewardPerCode,
      totalBudget,
      expirationTimestamp,
      cidActaIPFS,
      cidManifiestoIPFS
    ) => {
      const expDate = new Date(Number(expirationTimestamp) * 1000).toLocaleString("es-ES");
      sendTelegramAlert(
        `🌳 <b>Nueva Campaña Merkle #${Number(campaignId)} Registrada</b>\n` +
          `• Marca: <code>${brand}</code>\n` +
          `• Merkle Root: <code>${merkleRoot.slice(0, 18)}...</code>\n` +
          `• Premio/código: <b>${ethers.utils.formatEther(rewardPerCode)} ETH</b> (Total: ${ethers.utils.formatEther(totalBudget)} ETH)\n` +
          `• Caduca: <b>${expDate}</b>\n` +
          `• Manifiesto IPFS: <code>${cidManifiestoIPFS}</code>\n` +
          `• Acta IPFS: <code>${cidActaIPFS}</code>`
      );
    }
  );

  contract.on(
    "MerkleRewardClaimed",
    (campaignId, winner, leafHash, amount, newTier, posTerminal, cidTicketIPFS) => {
      sendTelegramAlert(
        `🎉🌳 <b>¡Premio Merkle Canjeado (Campaña #${Number(campaignId)})!</b>\n` +
          `• Ganador: <code>${winner}</code>\n` +
          `• Premio: <b>${ethers.utils.formatEther(amount)} ETH</b>\n` +
          `• Nuevo Tier: <b>${TIER_LABELS[newTier] || newTier}</b>\n` +
          `• TPV Firmante: <code>${posTerminal}</code>\n` +
          `• Ticket JSON IPFS: <code>${cidTicketIPFS}</code>`
      );
    }
  );

  contract.on("TransferSingle", (operator, from, to, id, value) => {
    const sbtNames = { 1: "🥉 Bronce (#1)", 2: "🥈 Plata (#2)", 3: "🥇 Oro (#3)" };
    const badge = sbtNames[Number(id)] || `SBT #${Number(id)}`;
    if (from === ethers.constants.AddressZero) {
      sendTelegramAlert(
        `🏅 <b>Insignia Soulbound Token (ERC-1155) Acuñada</b>\n` +
          `• Usuario: <code>${to}</code>\n` +
          `• Insignia: <b>${badge}</b> (Intransferible)`
      );
    } else if (to === ethers.constants.AddressZero) {
      sendTelegramAlert(
        `🔥 <b>Insignia Soulbound Token Quemada (Degradación por Fraude)</b>\n` +
          `• Usuario: <code>${from}</code>\n` +
          `• Insignia revocada: <b>${badge}</b>`
      );
    }
  });

  contract.on("FundsWithdrawn", (brand, amount) => {
    sendTelegramAlert(
      `💸 <b>Retiro de Escrow Sobrante</b>\n• Marca: <code>${brand}</code>\n• Importe: <b>${ethers.utils.formatEther(
        amount
      )} ETH</b>`
    );
  });

  contract.on("FileStoredIPFS", (user, cidIPFS, tipo) => {
    sendTelegramAlert(
      `📦 <b>Documento Registrado en IPFS</b>\n• Autor: <code>${user}</code>\n• Tipo: <b>${tipo}</b>\n• CID: <code>${cidIPFS}</code>`
    );
  });
}

main().catch((err) => {
  console.error("Error iniciando el monitor:", err);
  process.exit(1);
});
