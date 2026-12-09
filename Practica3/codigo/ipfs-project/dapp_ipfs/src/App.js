import React, { useEffect, useState, useCallback } from "react";
import "./App.css";
import { create } from "kubo-rpc-client";
import { ethers } from "ethers";
import { Buffer } from "buffer";
import logo from "./ethereumLogo.png";
import { addresses, abis } from "./contracts/src";
import {
  generateNotaryKeyPair,
  hasLocalNotaryPrivateKey,
  encryptTicketForNotary,
  buildTicketMetadataEnvelope,
  decryptTicketAsNotary,
} from "./utils/cryptoIpfs";
import {
  computePromoLeaf,
  buildMerkleTree,
  getMerkleProof,
} from "./utils/merkleTree";

const ZERO_ADDRESS =
  "0x0000000000000000000000000000000000000000000000000000000000000000";
const SEPOLIA_CHAIN_ID = 11155111;

const TIER_NAMES = ["Bronce (Nivel 0)", "Plata (Nivel 1)", "Oro (Nivel 2)"];

const ROLE_META = {
  STORE_ADMIN: {
    label: "Administrador del Comercio (storeAdmin)",
    icon: "🏪",
    defaultTab: "admin",
    color: "#d29922",
  },
  NOTARY: {
    label: "Notario Auditor (notary)",
    icon: "⚖️",
    defaultTab: "notario",
    color: "#a371f7",
  },
  BRAND: {
    label: "Marca Proveedora Autorizada (brand)",
    icon: "🏷️",
    defaultTab: "marca",
    color: "#2ea043",
  },
  POS_TERMINAL: {
    label: "Terminal Punto de Venta (TPV / Caja)",
    icon: "🧾",
    defaultTab: "tpv",
    color: "#f778ba",
  },
  CUSTOMER: {
    label: "Cliente (customer)",
    icon: "🛒",
    defaultTab: "canje",
    color: "#58a6ff",
  },
};

const IPFS_LOCAL_API =
  process.env.REACT_APP_IPFS_API_URL || "http://127.0.0.1:5001/api/v0";
const IPFS_REPLICA_API =
  process.env.REACT_APP_IPFS_REPLICA_URL || "http://127.0.0.1:5002/api/v0";
const IPFS_GATEWAY_URL =
  process.env.REACT_APP_IPFS_GATEWAY_URL || "http://127.0.0.1:8080/ipfs";

function App() {
  const [account, setAccount] = useState("");
  const [chainId, setChainId] = useState(null);
  const [role, setRole] = useState("CUSTOMER");
  const [isBlacklisted, setIsBlacklisted] = useState(false);
  const [storeAdmin, setStoreAdmin] = useState("");
  const [notaryAddress, setNotaryAddress] = useState("");
  const [notaryPubKeyOnChain, setNotaryPubKeyOnChain] = useState("");
  const [ipfsHash, setIpfsHash] = useState("");
  const [file, setFile] = useState(null);
  const [rawArrayBuffer, setRawArrayBuffer] = useState(null);
  const [fileName, setFileName] = useState("");
  const [fileMimeType, setFileMimeType] = useState("");
  const [activeTab, setActiveTab] = useState("canje");
  const [statusMsg, setStatusMsg] = useState("");
  const [loading, setLoading] = useState(false);

  // Conectividad IPFS (CORS seguro) y mitigación SPOF
  const [ipfsConnected, setIpfsConnected] = useState(false);
  const [pinataJwt, setPinataJwt] = useState(
    process.env.REACT_APP_PINATA_JWT || ""
  );
  const [enableReplicaPin, setEnableReplicaPin] = useState(false);
  const [lastPinStatus, setLastPinStatus] = useState("");

  // Perfil de fidelización, SBTs ERC-1155 y commit actual
  const [userProfile, setUserProfile] = useState({ points: 0, tier: 0 });
  const [userSBTs, setUserSBTs] = useState({
    bronze: false,
    silver: false,
    gold: false,
  });
  const [sbtUri, setSbtUri] = useState("");
  const [totalCampaigns, setTotalCampaigns] = useState(0);
  const [currentCommitHash, setCurrentCommitHash] = useState("");
  const [currentCommitBlock, setCurrentCommitBlock] = useState(0);

  // Admin: autorizar Marcas y TPVs
  const [brandToManage, setBrandToManage] = useState("");
  const [posToManage, setPosToManage] = useState("");

  // Cliente: Canje seguro Merkle (AES-256-GCM + JSON IPFS + Commit-Reveal + Firma TPV)
  const [claimCampaignId, setClaimCampaignId] = useState(1);
  const [claimCode, setClaimCode] = useState("OFERTA2026");
  const [claimSalt, setClaimSalt] = useState("SALT123");
  const [claimMetadataCid, setClaimMetadataCid] = useState("");
  const [claimPosSignature, setClaimPosSignature] = useState("");

  // TPV: Simulador de Caja Gadis (signMessage -> ecrecover)
  const [posCustomerAddr, setPosCustomerAddr] = useState("");
  const [posCode, setPosCode] = useState("OFERTA2026");
  const [posTicketCid, setPosTicketCid] = useState("");
  const [generatedPosSig, setGeneratedPosSig] = useState("");

  // Marca: Escrow y recuperación de campaña Merkle caducada
  const [escrowDepositEth, setEscrowDepositEth] = useState("0.01");
  const [escrowBalanceEth, setEscrowBalanceEth] = useState("0");
  const [reclaimCampaignId, setReclaimCampaignId] = useState(1);

  // Notario: Campaña Merkle masiva + Auditoría/Descifrado + Antifraude
  const [notaryCodesCsv, setNotaryCodesCsv] = useState(
    "OFERTA2026, OFERTA2027, OFERTA2028, OFERTA2029"
  );
  const [notarySalt, setNotarySalt] = useState("SALT123");
  const [notaryBrandAddr, setNotaryBrandAddr] = useState("");
  const [notaryAmountEth, setNotaryAmountEth] = useState("0.001");
  const [notaryTier, setNotaryTier] = useState(0);
  const [notaryDurationSec, setNotaryDurationSec] = useState(86400);

  // Notario: Auditoría de tickets Merkle
  const [auditCampaignId, setAuditCampaignId] = useState(1);
  const [auditCode, setAuditCode] = useState("OFERTA2026");
  const [auditSalt, setAuditSalt] = useState("SALT123");
  const [auditResult, setAuditResult] = useState(null);

  // Historial IPFS
  const [historialIPFS, setHistorialIPFS] = useState([]);

  const getContract = useCallback((withSigner = false) => {
    const provider = new ethers.providers.Web3Provider(window.ethereum);
    if (withSigner) {
      return new ethers.Contract(
        addresses.ipfs,
        abis.ipfs,
        provider.getSigner()
      );
    }
    return new ethers.Contract(addresses.ipfs, abis.ipfs, provider);
  }, []);

  const toBytes32Salt = (input) => {
    const trimmed = input.trim();
    if (trimmed.startsWith("0x") && trimmed.length === 66) {
      return trimmed;
    }
    return ethers.utils.formatBytes32String(trimmed);
  };

  const checkIPFSHealth = useCallback(async () => {
    try {
      const client = create({ url: IPFS_LOCAL_API });
      await client.id();
      setIpfsConnected(true);
    } catch {
      setIpfsConnected(false);
    }
  }, []);

  const loadUserData = useCallback(
    async (currentAccount, autoSwitchTab = false) => {
      try {
        const addr = currentAccount || account;
        if (!addr || !window.ethereum) return;

        const provider = new ethers.providers.Web3Provider(window.ethereum);
        const network = await provider.getNetwork();
        setChainId(network.chainId);

        const contract = getContract(false);

        const currentFile = await contract.userFiles(addr);
        setIpfsHash(
          currentFile && currentFile !== ZERO_ADDRESS ? currentFile : ""
        );

        if (contract.storeAdmin) setStoreAdmin(await contract.storeAdmin());
        if (contract.notary) setNotaryAddress(await contract.notary());
        if (contract.notaryPublicKey)
          setNotaryPubKeyOnChain(await contract.notaryPublicKey());
        if (contract.blacklisted)
          setIsBlacklisted(await contract.blacklisted(addr));
        if (contract.sbtBaseURI) setSbtUri(await contract.sbtBaseURI());
        if (contract.campaignCount) {
          const count = Number(await contract.campaignCount());
          setTotalCampaigns(count);
          if (count > 0) {
            setClaimCampaignId(count);
            setAuditCampaignId(count);
            setReclaimCampaignId(count);
          }
        }

        let detectedRole = "CUSTOMER";
        try {
          if (contract.getRoleOf) {
            detectedRole = await contract.getRoleOf(addr);
          }
        } catch (roleErr) {
          console.warn("No se pudo detectar el rol on-chain:", roleErr.message);
        }

        setRole(detectedRole);
        if (autoSwitchTab && ROLE_META[detectedRole]) {
          setActiveTab(ROLE_META[detectedRole].defaultTab);
        }

        if (contract.getUserProfile) {
          const profile = await contract.getUserProfile(addr);
          setUserProfile({
            points: Number(profile.points),
            tier: Number(profile.tier),
          });
        }

        if (contract.getUserSBTs) {
          const sbts = await contract.getUserSBTs(addr);
          setUserSBTs({
            bronze: Boolean(sbts.bronze),
            silver: Boolean(sbts.silver),
            gold: Boolean(sbts.gold),
          });
        }

        if (contract.claimCommits && contract.commitBlock) {
          const cHash = await contract.claimCommits(addr);
          const cBlk = await contract.commitBlock(addr);
          setCurrentCommitHash(cHash !== ZERO_ADDRESS ? cHash : "");
          setCurrentCommitBlock(Number(cBlk));
        }

        if (contract.brandEscrow) {
          const escrowWei = await contract.brandEscrow(addr);
          setEscrowBalanceEth(ethers.utils.formatEther(escrowWei));
        }

        if (contract.obtenerHistorialIPFS) {
          const items = await contract.obtenerHistorialIPFS(addr);
          setHistorialIPFS(items);
        }
      } catch (error) {
        console.warn("Aviso al leer datos del contrato:", error.message);
      }
    },
    [account, getContract]
  );

  useEffect(() => {
    checkIPFSHealth();

    async function connectWallet() {
      if (!window.ethereum) {
        setStatusMsg("MetaMask no detectado en el navegador.");
        return;
      }
      try {
        const accounts = await window.ethereum.request({
          method: "eth_requestAccounts",
        });
        if (accounts.length > 0) {
          setAccount(accounts[0]);
          await loadUserData(accounts[0], true);
        }
      } catch (err) {
        console.error("Error conectando con MetaMask:", err);
      }
    }
    connectWallet();

    if (window.ethereum) {
      const handleAccountsChanged = async (accounts) => {
        if (accounts.length > 0) {
          setAccount(accounts[0]);
          setStatusMsg(`Cuenta cambiada en MetaMask: ${accounts[0]}`);
          await loadUserData(accounts[0], true);
        } else {
          setAccount("");
          setRole("CUSTOMER");
        }
      };
      const handleChainChanged = () => window.location.reload();

      window.ethereum.on("accountsChanged", handleAccountsChanged);
      window.ethereum.on("chainChanged", handleChainChanged);
      return () => {
        window.ethereum.removeListener("accountsChanged", handleAccountsChanged);
        window.ethereum.removeListener("chainChanged", handleChainChanged);
      };
    }
  }, [checkIPFSHealth, loadUserData]);

  // Subir bytes a IPFS (Nodo Local + Réplica Docker 5002 + Pinata opcional)
  const uploadToIPFSNode = async (payloadBytes, originalName = "documento") => {
    const client = create({ url: IPFS_LOCAL_API });
    const result = await client.add(payloadBytes);
    const cidStr = result.cid.toString();

    try {
      await client.files.mkdir("/promo_escrow", { parents: true });
    } catch {}
    try {
      await client.files.cp(`/ipfs/${cidStr}`, `/promo_escrow/${cidStr}`);
    } catch {}

    const pinBadges = ["Nodo Local (5001)"];

    if (enableReplicaPin) {
      try {
        const replicaClient = create({ url: IPFS_REPLICA_API });
        await replicaClient.add(payloadBytes);
        pinBadges.push("Réplica Notario (5002)");
      } catch (repErr) {
        console.warn("No se pudo replicar en nodo secundario:", repErr.message);
      }
    }

    if (pinataJwt && pinataJwt.trim().length > 20) {
      try {
        const formData = new FormData();
        const blob = new Blob([payloadBytes]);
        formData.append("file", blob, originalName);
        const resp = await fetch(
          "https://api.pinata.cloud/pinning/pinFileToIPFS",
          {
            method: "POST",
            headers: { Authorization: `Bearer ${pinataJwt.trim()}` },
            body: formData,
          }
        );
        if (resp.ok) pinBadges.push("Pinata Cloud");
      } catch (pinErr) {
        console.warn("Aviso Pinata:", pinErr.message);
      }
    }

    setLastPinStatus(
      pinBadges.length > 1
        ? `📌 Replicado en: ${pinBadges.join(" + ")}`
        : "⚠️ Solo en nodo local Docker (SPOF en PoC; activar Pinata/Réplica en producción)"
    );
    setIpfsConnected(true);
    return cidStr;
  };

  const retrieveFile = (e) => {
    const data = e.target.files[0];
    if (!data) return;
    setFileName(data.name);
    setFileMimeType(data.type || "application/octet-stream");
    const reader = new window.FileReader();
    reader.readAsArrayBuffer(data);
    reader.onloadend = () => {
      setRawArrayBuffer(reader.result);
      setFile(Buffer.from(reader.result));
    };
    e.preventDefault();
  };

  // ==========================================
  //  0. ADMIN: AUTORIZAR MARCAS Y TPVS
  // ==========================================
  const handleAuthorizeBrand = async (status) => {
    if (!ethers.utils.isAddress(brandToManage)) {
      alert("Introduce una dirección Ethereum válida (0x...) para la Marca.");
      return;
    }
    setLoading(true);
    try {
      const tx = await getContract(true).authorizeBrand(brandToManage, status);
      await tx.wait();
      setStatusMsg(
        status
          ? `✅ Marca ${brandToManage} autorizada correctamente.`
          : `🚫 Marca ${brandToManage} revocada.`
      );
      if (status) setNotaryBrandAddr(brandToManage);
      await loadUserData(account);
    } catch (error) {
      setStatusMsg(`Error: ${error.reason || error.message}`);
    } finally {
      setLoading(false);
    }
  };

  const handleAuthorizePos = async (status) => {
    if (!ethers.utils.isAddress(posToManage)) {
      alert("Introduce una dirección Ethereum válida (0x...) para el TPV.");
      return;
    }
    setLoading(true);
    try {
      const tx = await getContract(true).authorizePosTerminal(
        posToManage,
        status
      );
      await tx.wait();
      setStatusMsg(
        status
          ? `✅ TPV (Caja) ${posToManage} autorizado correctamente.`
          : `🚫 TPV ${posToManage} revocado.`
      );
      await loadUserData(account);
    } catch (error) {
      setStatusMsg(`Error: ${error.reason || error.message}`);
    } finally {
      setLoading(false);
    }
  };

  // ==========================================
  //  1. CLIENTE: CIFRADO AES-GCM + COMMIT-REVEAL + CANJE MERKLE + SBT
  // ==========================================
  const handleEncryptAndUploadTicket = async () => {
    if (!rawArrayBuffer) {
      alert("Selecciona primero el archivo del ticket de compra.");
      return;
    }
    setLoading(true);
    try {
      setStatusMsg(
        "1/3 Cifrando ticket en cliente con AES-256-GCM y RSA-OAEP del Notario..."
      );
      const { encryptedBytes, ivBase64, encryptedAesKeyBase64 } =
        await encryptTicketForNotary(rawArrayBuffer, notaryPubKeyOnChain);

      setStatusMsg("2/3 Subiendo binario cifrado del ticket a IPFS (fileCid)...");
      const fileCid = await uploadToIPFSNode(
        encryptedBytes,
        `${fileName || "ticket"}.enc`
      );

      const saltBytes32 = toBytes32Salt(claimSalt);
      const leafHash = computePromoLeaf(claimCode, saltBytes32);

      setStatusMsg(
        "3/3 Empaquetando envoltorio JSON estructurado y subiendo a IPFS..."
      );
      const envelope = buildTicketMetadataEnvelope({
        campaignCodeHash: leafHash,
        customerAddress: account,
        fileName: fileName || "ticket.txt",
        mimeType: fileMimeType,
        fileCid,
        ivBase64,
        encryptedAesKeyBase64,
      });

      const jsonBytes = new TextEncoder().encode(
        JSON.stringify(envelope, null, 2)
      );
      const metadataCid = await uploadToIPFSNode(jsonBytes, "metadata.json");

      setClaimMetadataCid(metadataCid);
      setPosTicketCid(metadataCid);
      setPosCustomerAddr(account);
      setPosCode(claimCode);
      setIpfsHash(metadataCid);
      setStatusMsg(
        `🔐 Ticket cifrado (fileCid: ${fileCid}) y JSON subido (metadataCid: ${metadataCid}). Ahora envía el Commit y solicita la firma del TPV.`
      );
    } catch (error) {
      setStatusMsg(`Error cifrando/subiendo ticket: ${error.message}`);
    } finally {
      setLoading(false);
    }
  };

  const handleCommitClaim = async () => {
    setLoading(true);
    try {
      const saltBytes32 = toBytes32Salt(claimSalt);
      const blindCommit = ethers.utils.solidityKeccak256(
        ["string", "bytes32", "address"],
        [claimCode, saltBytes32, account]
      );
      setStatusMsg(
        `Enviando Commit Anti Front-Running (${blindCommit.slice(0, 14)}...)...`
      );
      const tx = await getContract(true).commitClaim(blindCommit);
      await tx.wait();
      setStatusMsg(
        `🛡️ Commit registrado. Espera 1 bloque (≈12 s en Sepolia) y ejecuta el Paso 3 (claimMerkleReward) con la firma del TPV.`
      );
      await loadUserData(account);
    } catch (error) {
      setStatusMsg(`Error en commitClaim: ${error.reason || error.message}`);
    } finally {
      setLoading(false);
    }
  };

  const handleClaimMerkleReward = async (e) => {
    e.preventDefault();
    if (!claimMetadataCid) {
      alert("Primero cifra y sube el ticket para obtener el metadataCid.");
      return;
    }
    if (!claimPosSignature || !claimPosSignature.startsWith("0x")) {
      alert("Necesitas la firma digital del TPV (Caja) para verificar el ticket.");
      return;
    }
    setLoading(true);
    try {
      const contractRead = getContract(false);
      const camp = await contractRead.campaigns(Number(claimCampaignId));
      if (!camp.cidManifiestoIPFS) {
        throw new Error(`La campaña Merkle #${claimCampaignId} no existe.`);
      }

      setStatusMsg(
        `1/2 Descargando Manifiesto Merkle desde IPFS (${camp.cidManifiestoIPFS}) y calculando merkleProof O(log N)...`
      );
      const manifestResp = await fetch(
        `${IPFS_GATEWAY_URL}/${camp.cidManifiestoIPFS}`
      );
      if (!manifestResp.ok) {
        throw new Error("No se pudo descargar el manifiesto Merkle desde IPFS.");
      }
      const manifest = await manifestResp.json();

      const saltBytes32 = toBytes32Salt(claimSalt);
      const leaf = computePromoLeaf(claimCode, saltBytes32);
      const merkleProof = getMerkleProof(manifest.layers, leaf);

      setStatusMsg(
        `2/2 Validando Commit-Reveal, firma TPV y MerkleProof (${merkleProof.length} nodos) en Sepolia...`
      );
      const tx = await getContract(true).claimMerkleReward(
        Number(claimCampaignId),
        claimCode,
        saltBytes32,
        merkleProof,
        claimMetadataCid,
        claimPosSignature.trim()
      );
      await tx.wait();

      setStatusMsg(
        `🎉🌳 ¡Premio Merkle canjeado (Campaña #${claimCampaignId})! Has recibido el ETH, +100 pts y tu Insignia Soulbound Token (ERC-1155).`
      );
      await loadUserData(account);
    } catch (error) {
      setStatusMsg(`Error en el canje Merkle: ${error.reason || error.message}`);
    } finally {
      setLoading(false);
    }
  };

  // Prueba en vivo de que el SBT ERC-1155 es NO TRANSFERIBLE
  const handleTestSbtTransfer = async () => {
    setLoading(true);
    try {
      await getContract(true).safeTransferFrom(
        account,
        notaryAddress || storeAdmin,
        1,
        1,
        "0x"
      );
      setStatusMsg("Error inesperado: la transferencia debería haberse bloqueado.");
    } catch (error) {
      setStatusMsg(
        `✅ Protección SBT verificada: el Smart Contract bloqueó la transferencia con -> "${
          error.reason || error.message
        }"`
      );
    } finally {
      setLoading(false);
    }
  };

  // ==========================================
  //  2. TPV (CAJA GADIS): FIRMA DIGITAL (signMessage)
  // ==========================================
  const handlePosSignTicket = async (e) => {
    e.preventDefault();
    if (!ethers.utils.isAddress(posCustomerAddr)) {
      alert("Introduce una dirección Ethereum válida para el cliente.");
      return;
    }
    if (!posCode || !posTicketCid) {
      alert("Introduce el código promocional y el metadataCid del ticket.");
      return;
    }
    setLoading(true);
    try {
      const provider = new ethers.providers.Web3Provider(window.ethereum);
      const signer = provider.getSigner();

      const ticketHash = ethers.utils.solidityKeccak256(
        ["string", "string", "address"],
        [posCode, posTicketCid.trim(), posCustomerAddr.trim()]
      );
      const signature = await signer.signMessage(
        ethers.utils.arrayify(ticketHash)
      );

      setGeneratedPosSig(signature);
      setClaimPosSignature(signature);
      setStatusMsg(
        `✍️ Ticket firmado por el TPV (${account}). Firma copiada automáticamente a la pestaña Cliente.`
      );
    } catch (error) {
      setStatusMsg(`Error firmando ticket en TPV: ${error.message}`);
    } finally {
      setLoading(false);
    }
  };

  // ==========================================
  //  3. MARCA: ESCROW Y RECUPERACIÓN CAMPAÑA MERKLE CADUCADA
  // ==========================================
  const handleDepositEscrow = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      const tx = await getContract(true).depositEscrow({
        value: ethers.utils.parseEther(escrowDepositEth),
      });
      await tx.wait();
      setStatusMsg(`¡Depósito de ${escrowDepositEth} ETH en Escrow completado!`);
      await loadUserData(account);
    } catch (error) {
      setStatusMsg(`Error: ${error.reason || error.message}`);
    } finally {
      setLoading(false);
    }
  };

  const handleWithdrawEscrow = async () => {
    setLoading(true);
    try {
      const tx = await getContract(true).withdrawUnusedEscrow();
      await tx.wait();
      setStatusMsg("¡Fondos sobrantes de Escrow retirados correctamente!");
      await loadUserData(account);
    } catch (error) {
      setStatusMsg(`Error: ${error.reason || error.message}`);
    } finally {
      setLoading(false);
    }
  };

  const handleReclaimExpiredCampaign = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      setStatusMsg(
        `Recuperando saldo sobrante de la Campaña Merkle #${reclaimCampaignId}...`
      );
      const tx = await getContract(true).reclaimExpiredCampaignFunds(
        Number(reclaimCampaignId)
      );
      await tx.wait();
      setStatusMsg(
        `⏳ ¡Presupuesto no canjeado de la Campaña #${reclaimCampaignId} devuelto a tu wallet!`
      );
      await loadUserData(account);
    } catch (error) {
      setStatusMsg(
        `Error recuperando fondos caducados: ${error.reason || error.message}`
      );
    } finally {
      setLoading(false);
    }
  };

  // ==========================================
  //  4. NOTARIO: CLAVE RSA, CAMPAÑA MERKLE MASIVA, AUDITORÍA Y FRAUDE
  // ==========================================
  const handleGenerateAndPublishNotaryKey = async () => {
    setLoading(true);
    try {
      setStatusMsg("Generando par RSA-OAEP (2048 bits) en el navegador...");
      const { pubKeyBase64 } = await generateNotaryKeyPair();
      setStatusMsg("Publicando clave pública RSA en Sepolia...");
      const tx = await getContract(true).setNotaryPublicKey(pubKeyBase64);
      await tx.wait();
      setNotaryPubKeyOnChain(pubKeyBase64);
      setStatusMsg(
        "🔑 Clave pública RSA-OAEP publicada on-chain. Los clientes ya pueden cifrar sus tickets (RGPD)."
      );
    } catch (error) {
      setStatusMsg(`Error publicando clave RSA: ${error.reason || error.message}`);
    } finally {
      setLoading(false);
    }
  };

  const handleRegisterMerkleCampaign = async (e) => {
    e.preventDefault();
    if (!file) {
      alert("Selecciona el documento PDF/TXT del Acta Notarial.");
      return;
    }
    if (!ethers.utils.isAddress(notaryBrandAddr)) {
      alert("Introduce la dirección Ethereum de la Marca autorizada.");
      return;
    }
    const codesList = notaryCodesCsv
      .split(",")
      .map((c) => c.trim())
      .filter(Boolean);
    if (codesList.length === 0) {
      alert("Introduce al menos un código separado por comas.");
      return;
    }

    setLoading(true);
    try {
      setStatusMsg("1/3 Subiendo Acta Notarial a IPFS...");
      const cidActa = await uploadToIPFSNode(file, fileName || "acta.txt");

      setStatusMsg(
        `2/3 Construyendo Árbol de Merkle para ${codesList.length} códigos y subiendo Manifiesto JSON a IPFS...`
      );
      const saltBytes32 = toBytes32Salt(notarySalt);
      const leaves = codesList.map((code) => computePromoLeaf(code, saltBytes32));
      const { root, layers } = buildMerkleTree(leaves);

      const expirationTs =
        Math.floor(Date.now() / 1000) + Number(notaryDurationSec);
      const manifestObj = {
        schema: "PromoEscrowMerkleManifest/v1",
        createdAt: new Date().toISOString(),
        brand: notaryBrandAddr,
        totalCodes: leaves.length,
        rewardPerCodeEth: notaryAmountEth,
        tierRequired: Number(notaryTier),
        expirationTimestamp: expirationTs,
        cidActaIPFS: cidActa,
        merkleRoot: root,
        leaves,
        layers,
      };
      const manifestBytes = new TextEncoder().encode(
        JSON.stringify(manifestObj, null, 2)
      );
      const cidManifiesto = await uploadToIPFSNode(
        manifestBytes,
        "merkle_manifest.json"
      );

      const rewardWei = ethers.utils.parseEther(notaryAmountEth);
      setStatusMsg(
        `3/3 Registrando únicamente la Merkle Root (${root.slice(
          0,
          14
        )}...) en Sepolia (ahorro >90 % gas)...`
      );

      const tx = await getContract(true).registerCampaign(
        root,
        notaryBrandAddr,
        rewardWei,
        leaves.length,
        Number(notaryTier),
        expirationTs,
        cidActa,
        cidManifiesto
      );
      await tx.wait();

      setIpfsHash(cidManifiesto);
      setStatusMsg(
        `🌳 ¡Campaña Merkle registrada! ${leaves.length} códigos condensados en 1 Merkle Root (${root.slice(
          0,
          14
        )}...) | Manifiesto IPFS: ${cidManifiesto}`
      );
      await loadUserData(account);
    } catch (error) {
      setStatusMsg(
        `Error registrando campaña Merkle: ${error.reason || error.message}`
      );
    } finally {
      setLoading(false);
    }
  };

  const handleAuditAndDecryptMerkle = async () => {
    setLoading(true);
    setAuditResult(null);
    try {
      const saltBytes32 = toBytes32Salt(auditSalt);
      const leafHash = computePromoLeaf(auditCode, saltBytes32);
      const contractRead = getContract(false);
      const cId = Number(auditCampaignId);

      const rec = await contractRead.merkleClaims(cId, leafHash);
      if (!rec.winner || rec.winner === ethers.constants.AddressZero) {
        setStatusMsg(
          `El código ${auditCode} aún no ha sido canjeado en la Campaña #${cId}.`
        );
        setLoading(false);
        return;
      }

      const winner = rec.winner;
      const metadataCid = rec.ticketCid;
      const isFraudulent = rec.fraudulent;

      setStatusMsg(
        "Descargando JSON de metadatos y descifrando ticket con RSA-OAEP + AES-256-GCM..."
      );
      const decrypted = await decryptTicketAsNotary(
        metadataCid,
        IPFS_GATEWAY_URL
      );

      setAuditResult({
        campaignId: cId,
        leafHash,
        winner,
        isFraudulent,
        metadataCid,
        ...decrypted,
      });
      setStatusMsg("🔓 Ticket descifrado correctamente en el navegador del Notario.");
    } catch (error) {
      setStatusMsg(`Error auditando/descifrando ticket: ${error.message}`);
    } finally {
      setLoading(false);
    }
  };

  const handleFlagFraudMerkle = async () => {
    if (!auditResult || !auditResult.leafHash) return;
    setLoading(true);
    try {
      setStatusMsg(
        `Marcando fraude en Campaña #${auditResult.campaignId}: degradando Tier, quemando SBT y añadiendo a blacklisted...`
      );
      const tx = await getContract(true).flagFraudulentMerkleTicket(
        auditResult.campaignId,
        auditResult.leafHash
      );
      await tx.wait();
      setAuditResult({ ...auditResult, isFraudulent: true });
      setStatusMsg(
        `🚨 Fraude sancionado: -100 pts, SBT quemado (burn) y cuenta ${auditResult.winner} añadida a blacklisted.`
      );
      await loadUserData(account);
    } catch (error) {
      setStatusMsg(`Error marcando fraude: ${error.reason || error.message}`);
    } finally {
      setLoading(false);
    }
  };

  // 5. Subida directa IPFS (setFileIPFS)
  const handleBasicIPFSUpload = async (e) => {
    e.preventDefault();
    if (!file) {
      alert("Selecciona un archivo primero.");
      return;
    }
    setLoading(true);
    try {
      const cid = await uploadToIPFSNode(file, fileName || "archivo.bin");
      const tx = await getContract(true).setFileIPFS(cid);
      await tx.wait();
      setIpfsHash(cid);
      setStatusMsg(`Archivo guardado en IPFS y Ethereum con CID: ${cid}`);
      await loadUserData(account);
    } catch (error) {
      setStatusMsg(`Error: ${error.reason || error.message}`);
    } finally {
      setLoading(false);
    }
  };

  const roleInfo = ROLE_META[role] || ROLE_META.CUSTOMER;
  const isSepolia = chainId === SEPOLIA_CHAIN_ID;

  const getStatusClass = () => {
    if (loading) return "status-box loading";
    const lower = statusMsg.toLowerCase();
    if (lower.startsWith("error") || lower.includes("error ")) return "status-box error";
    if (
      statusMsg.includes("✅") ||
      statusMsg.includes("🎉") ||
      statusMsg.includes("🔓") ||
      statusMsg.includes("🔑") ||
      statusMsg.includes("🌳") ||
      statusMsg.includes("🛡️") ||
      statusMsg.includes("✍️") ||
      statusMsg.includes("¡")
    ) {
      return "status-box success";
    }
    return "status-box";
  };

  return (
    <div className="App">
      <header className="App-header">
        <div className="top-bar">
          <img src={logo} className="App-logo-small" alt="logo" />
          <div>
            <h2>PromoEscrowLoyalty + IPFS (Trabajo Tutelado Completo)</h2>
            <p className="subtitle">
              Merkle Tree · Soulbound Tokens (ERC-1155) · RGPD (AES-256-GCM + RSA)
              · Commit-Reveal · Firma TPV · Antifraude
            </p>
          </div>
        </div>

        {/* Banner de Estado */}
        <div className="profile-banner">
          <div className="wallet-row">
            <div>
              <strong>Tu Wallet:</strong>{" "}
              <code>{account || "No conectada"}</code>
            </div>
            <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
              {isBlacklisted && (
                <span
                  className="role-pill"
                  style={{ borderColor: "#f85149", color: "#f85149" }}
                >
                  🚨 LISTA NEGRA
                </span>
              )}
              <span
                className="role-pill"
                style={{ borderColor: roleInfo.color, color: roleInfo.color }}
              >
                {roleInfo.icon} {roleInfo.label}
              </span>
            </div>
          </div>

          <div className="profile-metrics">
            <span className="badge">
              {isSepolia ? "🟢 Red: Sepolia" : `⚠️ Red ID: ${chainId || "?"}`}
            </span>
            <span className="badge">
              {ipfsConnected
                ? "🟢 IPFS Local 5001 (CORS: localhost:3000)"
                : "🔴 IPFS Local desconectado"}
            </span>
            <span className="badge">
              🌳 Campañas Merkle: <strong>{totalCampaigns}</strong>
            </span>
            <span className="badge">
              🏆 Tier: <strong>{TIER_NAMES[userProfile.tier] || "Bronce"}</strong>{" "}
              ({userProfile.points} pts)
            </span>
            <span className="badge">
              🏦 Escrow: <strong>{escrowBalanceEth} ETH</strong>
            </span>
          </div>

          {/* Insignias Soulbound Tokens (ERC-1155) en cabecera */}
          <div className="sbt-row">
            <span className={userSBTs.bronze ? "sbt-pill owned-bronze" : "sbt-pill"}>
              🥉 SBT Bronce (#1) {userSBTs.bronze ? "✓" : "🔒"}
            </span>
            <span className={userSBTs.silver ? "sbt-pill owned-silver" : "sbt-pill"}>
              🥈 SBT Plata (#2) {userSBTs.silver ? "✓" : "🔒"}
            </span>
            <span className={userSBTs.gold ? "sbt-pill owned-gold" : "sbt-pill"}>
              🥇 SBT Oro (#3) {userSBTs.gold ? "✓" : "🔒"}
            </span>
          </div>

          {notaryAddress && (
            <small style={{ color: "#8b949e" }}>
              Admin: <code>{storeAdmin}</code> | Notario:{" "}
              <code>{notaryAddress}</code> | RSA:{" "}
              {notaryPubKeyOnChain ? "✅" : "⏳"}
            </small>
          )}
        </div>

        {/* Pestañas por Actor */}
        <div className="tabs">
          <button
            className={activeTab === "admin" ? "tab-btn active" : "tab-btn"}
            onClick={() => setActiveTab("admin")}
          >
            🏪 0. Admin {role !== "STORE_ADMIN" ? "🔒" : ""}
          </button>
          <button
            className={activeTab === "canje" ? "tab-btn active" : "tab-btn"}
            onClick={() => setActiveTab("canje")}
          >
            🛒 1. Cliente + SBT {role !== "CUSTOMER" ? "🔒" : ""}
          </button>
          <button
            className={activeTab === "tpv" ? "tab-btn active" : "tab-btn"}
            onClick={() => setActiveTab("tpv")}
          >
            🧾 2. TPV Caja {role !== "POS_TERMINAL" ? "🔒" : ""}
          </button>
          <button
            className={activeTab === "marca" ? "tab-btn active" : "tab-btn"}
            onClick={() => setActiveTab("marca")}
          >
            🏷️ 3. Marca {role !== "BRAND" ? "🔒" : ""}
          </button>
          <button
            className={activeTab === "notario" ? "tab-btn active" : "tab-btn"}
            onClick={() => setActiveTab("notario")}
          >
            ⚖️ 4. Notario Merkle {role !== "NOTARY" ? "🔒" : ""}
          </button>
          <button
            className={activeTab === "ipfs" ? "tab-btn active" : "tab-btn"}
            onClick={() => {
              setActiveTab("ipfs");
              loadUserData(account);
              checkIPFSHealth();
            }}
          >
            📦 5. IPFS e Historial
          </button>
        </div>

        {/* PESTAÑA 0: ADMIN */}
        {activeTab === "admin" && (
          <div className="card">
            <h3>Administrador del Comercio (<code>onlyStoreAdmin</code>)</h3>
            {role !== "STORE_ADMIN" && (
              <div className="role-warning">
                🔒 Conecta la cuenta de Administrador (<code>{storeAdmin}</code>) en MetaMask.
              </div>
            )}
            <div className="section-block">
              <h4>1. Autorizar / Revocar Marcas Proveedoras</h4>
              <div className="form-vertical">
                <input
                  type="text"
                  value={brandToManage}
                  onChange={(e) => setBrandToManage(e.target.value)}
                  placeholder="0x... (Wallet de la Marca)"
                />
                <div style={{ display: "flex", gap: "10px" }}>
                  <button
                    type="button"
                    className="btn-primary"
                    style={{ flex: 1 }}
                    disabled={loading || role !== "STORE_ADMIN"}
                    onClick={() => handleAuthorizeBrand(true)}
                  >
                    ✅ Autorizar Marca
                  </button>
                  <button
                    type="button"
                    className="btn-primary"
                    style={{ flex: 1, background: "#da3633" }}
                    disabled={loading || role !== "STORE_ADMIN"}
                    onClick={() => handleAuthorizeBrand(false)}
                  >
                    🚫 Revocar Marca
                  </button>
                </div>
              </div>
            </div>

            <div className="section-block">
              <h4>2. Autorizar / Revocar Terminales TPV (Cajas Gadis)</h4>
              <div className="form-vertical">
                <input
                  type="text"
                  value={posToManage}
                  onChange={(e) => setPosToManage(e.target.value)}
                  placeholder="0x... (Wallet del TPV que firmará tickets)"
                />
                <div style={{ display: "flex", gap: "10px" }}>
                  <button
                    type="button"
                    className="btn-primary"
                    style={{ flex: 1 }}
                    disabled={loading || role !== "STORE_ADMIN"}
                    onClick={() => handleAuthorizePos(true)}
                  >
                    ✅ Autorizar TPV
                  </button>
                  <button
                    type="button"
                    className="btn-primary"
                    style={{ flex: 1, background: "#da3633" }}
                    disabled={loading || role !== "STORE_ADMIN"}
                    onClick={() => handleAuthorizePos(false)}
                  >
                    🚫 Revocar TPV
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* PESTAÑA 1: CLIENTE (MERKLE + AES-GCM + COMMIT-REVEAL + TPV + SBT) */}
        {activeTab === "canje" && (
          <div className="card">
            <h3>Cliente: Canje con Árbol de Merkle, RGPD, Commit-Reveal y SBT</h3>
            <div className="stepper">
              <div className={claimMetadataCid ? "step-item done" : "step-item"}>
                <span className="step-dot">{claimMetadataCid ? "✓" : "1"}</span>
                Ticket AES-GCM en IPFS
              </div>
              <div className={currentCommitHash ? "step-item done" : "step-item"}>
                <span className="step-dot">{currentCommitHash ? "✓" : "2"}</span>
                Commit Anti Front-Running
              </div>
              <div className={claimPosSignature ? "step-item done" : "step-item"}>
                <span className="step-dot">{claimPosSignature ? "✓" : "3"}</span>
                Firma TPV + Canje Merkle
              </div>
            </div>
            {role !== "CUSTOMER" && (
              <div className="role-warning">
                🔒 Estás conectado como <strong>{roleInfo.label}</strong>. Cambia en MetaMask a una cuenta de <strong>Cliente</strong>.
              </div>
            )}
            {isBlacklisted && (
              <div
                className="role-warning"
                style={{ borderColor: "#f85149", color: "#ffa198" }}
              >
                🚨 Esta wallet está en la lista negra por fraude detectado por el Notario.
              </div>
            )}

            <form className="form-vertical" onSubmit={handleClaimMerkleReward}>
              <label>
                ID de Campaña Merkle (<code>uint256 _campaignId</code>):
                <input
                  type="number"
                  min="1"
                  value={claimCampaignId}
                  onChange={(e) => setClaimCampaignId(e.target.value)}
                />
              </label>
              <label>
                Código Promocional (<code>string _code</code>):
                <input
                  type="text"
                  value={claimCode}
                  onChange={(e) => setClaimCode(e.target.value)}
                />
              </label>
              <label>
                Palabra Secreta / Salt (<code>bytes32 _salt</code>):
                <input
                  type="text"
                  value={claimSalt}
                  onChange={(e) => setClaimSalt(e.target.value)}
                />
              </label>

              <div className="section-block">
                <h4>Paso 1 — Privacidad RGPD: Cifrar Ticket (AES-256-GCM) y Subir JSON a IPFS</h4>
                <input type="file" name="ticket" onChange={retrieveFile} />
                <button
                  type="button"
                  className="btn-primary"
                  disabled={loading || role !== "CUSTOMER" || !notaryPubKeyOnChain}
                  onClick={handleEncryptAndUploadTicket}
                >
                  🔐 Cifrar Ticket (AES-256-GCM) y Subir JSON a IPFS
                </button>
                {claimMetadataCid && (
                  <small style={{ color: "#7ee787" }}>
                    JSON Metadata CID listo: <code>{claimMetadataCid}</code>
                  </small>
                )}
              </div>

              <div className="section-block">
                <h4>Paso 2 — Anti Front-Running: Enviar Commit Ciego (<code>commitClaim</code>)</h4>
                <button
                  type="button"
                  className="btn-primary"
                  style={{ background: "#8957e5" }}
                  disabled={loading || role !== "CUSTOMER" || isBlacklisted}
                  onClick={handleCommitClaim}
                >
                  🛡️ Enviar Commit Seguro (commitClaim)
                </button>
                {currentCommitHash && (
                  <small style={{ color: "#d2a8ff" }}>
                    Commit activo en bloque #{currentCommitBlock}:{" "}
                    <code>{currentCommitHash.slice(0, 18)}...</code>
                  </small>
                )}
              </div>

              <div className="section-block">
                <h4>Paso 3 — Prueba Merkle O(log N) + Firma TPV (<code>claimMerkleReward</code>)</h4>
                <label>
                  CID del JSON de Metadatos en IPFS:
                  <input
                    type="text"
                    value={claimMetadataCid}
                    onChange={(e) => setClaimMetadataCid(e.target.value)}
                    placeholder="Qm... (generado en Paso 1)"
                  />
                </label>
                <label>
                  Firma Digital del TPV (<code>bytes _posSignature</code>):
                  <input
                    type="text"
                    value={claimPosSignature}
                    onChange={(e) => setClaimPosSignature(e.target.value)}
                    placeholder="0x... (generada en la pestaña 2. TPV Caja)"
                  />
                </label>
                <button
                  type="submit"
                  className="btn-primary"
                  disabled={loading || role !== "CUSTOMER" || isBlacklisted}
                >
                  🎉🌳 Calcular MerkleProof y Reclamar Premio + SBT
                </button>
              </div>
            </form>

            {/* Sección Soulbound Tokens (ERC-1155 no transferibles) */}
            <div className="section-block" style={{ marginTop: "16px" }}>
              <h4>🏅 Mis Insignias Soulbound Tokens (ERC-1155 Intransferibles)</h4>
              <p className="card-desc" style={{ marginBottom: "8px" }}>
                URI de Metadatos IPFS: <code>{sbtUri || "ipfs://promoescrow-sbt/{id}.json"}</code>
              </p>
              <button
                type="button"
                className="btn-primary"
                style={{ background: "#6e40c9" }}
                disabled={loading}
                onClick={handleTestSbtTransfer}
              >
                🧪 Probar Transferencia SBT a otra Wallet (debe revertir)
              </button>
            </div>
          </div>
        )}

        {/* PESTAÑA 2: TPV (CAJA GADIS) */}
        {activeTab === "tpv" && (
          <div className="card">
            <h3>Simulador de TPV / Caja Gadis (Firma ECDSA verificada con <code>ecrecover</code>)</h3>
            {role !== "POS_TERMINAL" && (
              <div className="role-warning">
                🔒 Cambia en MetaMask a una cuenta de <strong>TPV autorizado</strong>.
              </div>
            )}
            <form className="form-vertical" onSubmit={handlePosSignTicket}>
              <label>
                Dirección Wallet del Cliente:
                <input
                  type="text"
                  value={posCustomerAddr}
                  onChange={(e) => setPosCustomerAddr(e.target.value)}
                  placeholder="0x..."
                />
              </label>
              <label>
                Código Promocional del producto:
                <input
                  type="text"
                  value={posCode}
                  onChange={(e) => setPosCode(e.target.value)}
                />
              </label>
              <label>
                CID del JSON del Ticket en IPFS (<code>metadataCid</code>):
                <input
                  type="text"
                  value={posTicketCid}
                  onChange={(e) => setPosTicketCid(e.target.value)}
                  placeholder="Qm..."
                />
              </label>
              <button
                type="submit"
                className="btn-primary"
                disabled={loading || role !== "POS_TERMINAL"}
              >
                ✍️ Firmar Ticket con Clave del TPV (signMessage)
              </button>
            </form>
            {generatedPosSig && (
              <div
                className="status-box"
                style={{ marginTop: "14px", wordBreak: "break-all" }}
              >
                <strong>Firma ECDSA generada (copiada automáticamente a la pestaña Cliente):</strong>
                <br />
                <code>{generatedPosSig}</code>
              </div>
            )}
          </div>
        )}

        {/* PESTAÑA 3: MARCA (ESCROW + RECLAIM CAMPAÑA MERKLE CADUCADA) */}
        {activeTab === "marca" && (
          <div className="card">
            <h3>Marca Proveedora: Escrow y Recuperación de Campañas Caducadas</h3>
            {role !== "BRAND" && (
              <div className="role-warning">
                🔒 Cambia en MetaMask a una cuenta de <strong>Marca autorizada</strong>.
              </div>
            )}
            <form className="form-vertical" onSubmit={handleDepositEscrow}>
              <label>
                Importe a depositar en Escrow (ETH):
                <input
                  type="number"
                  step="0.0001"
                  value={escrowDepositEth}
                  onChange={(e) => setEscrowDepositEth(e.target.value)}
                />
              </label>
              <button
                type="submit"
                className="btn-primary"
                disabled={loading || role !== "BRAND"}
              >
                Depositar Fondos en Escrow (depositEscrow)
              </button>
            </form>
            <button
              type="button"
              className="btn-primary"
              style={{ background: "#da3633", width: "100%", marginTop: "10px" }}
              onClick={handleWithdrawEscrow}
              disabled={loading || Number(escrowBalanceEth) <= 0}
            >
              Retirar Saldo Escrow No Asignado (withdrawUnusedEscrow)
            </button>

            <div className="section-block" style={{ marginTop: "20px" }}>
              <h4>⏳ Recuperar Saldo de Campaña Merkle Caducada (<code>reclaimExpiredCampaignFunds</code>)</h4>
              <form
                className="form-vertical"
                onSubmit={handleReclaimExpiredCampaign}
              >
                <label>
                  ID de Campaña Merkle caducada:
                  <input
                    type="number"
                    min="1"
                    value={reclaimCampaignId}
                    onChange={(e) => setReclaimCampaignId(e.target.value)}
                  />
                </label>
                <button
                  type="submit"
                  className="btn-primary"
                  style={{ background: "#9e6a03" }}
                  disabled={loading}
                >
                  ⏳ Recuperar ETH Sobrantes de Campaña Caducada
                </button>
              </form>
            </div>
          </div>
        )}

        {/* PESTAÑA 4: NOTARIO (CLAVE RSA + CAMPAÑA MERKLE + AUDITORÍA/FRAUDE) */}
        {activeTab === "notario" && (
          <div className="card">
            <h3>Notario Auditor (<code>onlyNotary</code>): Campañas Merkle, RSA y Antifraude</h3>
            {role !== "NOTARY" && (
              <div className="role-warning">
                🔒 Cambia en MetaMask a la cuenta de Notario (<code>{notaryAddress}</code>).
              </div>
            )}

            <div className="section-block">
              <h4>1. Clave Pública RSA-OAEP para Cifrado RGPD de Tickets</h4>
              <p className="card-desc" style={{ marginBottom: "10px" }}>
                On-chain: <strong>{notaryPubKeyOnChain ? "✅ Publicada" : "❌ Pendiente"}</strong> |
                Privada local: <strong>{hasLocalNotaryPrivateKey() ? "✅ Disponible" : "❌ No generada"}</strong>
              </p>
              <button
                type="button"
                className="btn-primary"
                style={{ background: "#8957e5" }}
                disabled={loading || role !== "NOTARY"}
                onClick={handleGenerateAndPublishNotaryKey}
              >
                🔑 Generar Par RSA-OAEP y Publicar Clave Pública On-Chain
              </button>
            </div>

            <div className="section-block">
              <h4>2. Registrar Campaña Masiva con Árbol de Merkle (<code>registerCampaign</code>)</h4>
              <p className="card-desc" style={{ marginBottom: "8px" }}>
                Genera el Árbol de Merkle fuera de cadena, sube el Manifiesto JSON a IPFS y guarda
                en Ethereum <strong>solo 1 raíz de 32 bytes</strong> (ahorro &gt; 90 % de gas).
              </p>
              <form
                className="form-vertical"
                onSubmit={handleRegisterMerkleCampaign}
              >
                <label>
                  Códigos Premiados de la campaña (separados por comas):
                  <input
                    type="text"
                    value={notaryCodesCsv}
                    onChange={(e) => setNotaryCodesCsv(e.target.value)}
                  />
                </label>
                <label>
                  Salt Secreto (<code>bytes32</code>):
                  <input
                    type="text"
                    value={notarySalt}
                    onChange={(e) => setNotarySalt(e.target.value)}
                  />
                </label>
                <label>
                  Dirección de la Marca autorizada:
                  <input
                    type="text"
                    value={notaryBrandAddr}
                    onChange={(e) => setNotaryBrandAddr(e.target.value)}
                    placeholder="0x..."
                  />
                </label>
                <label>
                  Premio por cada código (ETH):
                  <input
                    type="number"
                    step="0.0001"
                    value={notaryAmountEth}
                    onChange={(e) => setNotaryAmountEth(e.target.value)}
                  />
                </label>
                <label>
                  Categoría mínima (Tier):
                  <select
                    value={notaryTier}
                    onChange={(e) => setNotaryTier(Number(e.target.value))}
                  >
                    <option value={0}>0 - Bronce</option>
                    <option value={1}>1 - Plata</option>
                    <option value={2}>2 - Oro</option>
                  </select>
                </label>
                <label>
                  Caducidad de la Campaña (<code>expirationTimestamp</code>):
                  <select
                    value={notaryDurationSec}
                    onChange={(e) => setNotaryDurationSec(Number(e.target.value))}
                  >
                    <option value={120}>En 2 minutos (ideal para demo de caducidad)</option>
                    <option value={3600}>En 1 hora</option>
                    <option value={86400}>En 24 horas (1 día)</option>
                    <option value={2592000}>En 30 días</option>
                  </select>
                </label>
                <label>
                  Acta Notarial / Bases Legales (IPFS):
                  <input type="file" name="acta" onChange={retrieveFile} />
                </label>
                <button
                  type="submit"
                  className="btn-primary"
                  disabled={loading || role !== "NOTARY"}
                >
                  🌳 Generar Merkle Root, Subir Manifiesto + Acta y Registrar Campaña
                </button>
              </form>
            </div>

            <div className="section-block">
              <h4>3. Auditoría RGPD (Descifrar Ticket AES-GCM) y Sanción Antifraude (+ Burn SBT)</h4>
              <div className="form-vertical">
                <label>
                  ID de Campaña Merkle:
                  <input
                    type="number"
                    min="1"
                    value={auditCampaignId}
                    onChange={(e) => setAuditCampaignId(e.target.value)}
                  />
                </label>
                <label>
                  Código canjeado a auditar:
                  <input
                    type="text"
                    value={auditCode}
                    onChange={(e) => setAuditCode(e.target.value)}
                  />
                </label>
                <label>
                  Salt del código:
                  <input
                    type="text"
                    value={auditSalt}
                    onChange={(e) => setAuditSalt(e.target.value)}
                  />
                </label>
                <button
                  type="button"
                  className="btn-primary"
                  disabled={loading || role !== "NOTARY"}
                  onClick={handleAuditAndDecryptMerkle}
                >
                  🔓 Consultar y Descifrar Ticket (RSA-OAEP + AES-256-GCM)
                </button>
              </div>

              {auditResult && (
                <div className="audit-box">
                  <p>
                    <strong>Campaña:</strong> #{auditResult.campaignId} |{" "}
                    <strong>Ganador:</strong> <code>{auditResult.winner}</code>
                  </p>
                  <p>
                    <strong>JSON Metadata CID:</strong>{" "}
                    <code>{auditResult.metadataCid}</code>
                  </p>
                  <p>
                    <strong>Archivo Cifrado (fileCid):</strong>{" "}
                    <code>{auditResult.metadata.fileCid}</code> (
                    {auditResult.metadata.fileName})
                  </p>
                  <p>
                    <strong>Estado Fraude:</strong>{" "}
                    {auditResult.isFraudulent
                      ? "🚨 MARCADO COMO FRAUDE"
                      : "✅ Sin sanción"}
                  </p>
                  {auditResult.textPreview && (
                    <pre className="ticket-preview">{auditResult.textPreview}</pre>
                  )}
                  <div style={{ display: "flex", gap: "10px", marginTop: "10px" }}>
                    <a
                      href={auditResult.downloadUrl}
                      download={auditResult.metadata.fileName || "ticket_descifrado"}
                      className="btn-primary"
                      style={{ textDecoration: "none", textAlign: "center", flex: 1 }}
                    >
                      ⬇️ Descargar Ticket Descifrado
                    </a>
                    <button
                      type="button"
                      className="btn-primary"
                      style={{ background: "#da3633", flex: 1 }}
                      disabled={
                        loading || auditResult.isFraudulent || role !== "NOTARY"
                      }
                      onClick={handleFlagFraudMerkle}
                    >
                      🚨 Marcar Fraude (Burn SBT + Blacklist)
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* PESTAÑA 5: IPFS, PINNING E HISTORIAL */}
        {activeTab === "ipfs" && (
          <div className="card">
            <h3>Configuración IPFS (CORS Seguro / Anti-SPOF) e Historial</h3>
            <div className="pinning-box">
              <strong>Mitigación de SPOF (Pinning Distribuido / Replicación):</strong>
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={enableReplicaPin}
                  onChange={(e) => setEnableReplicaPin(e.target.checked)}
                />
                Replicar automáticamente en segundo nodo Docker (Notario, puerto 5002)
              </label>
              <label>
                JWT de Pinata (opcional):
                <input
                  type="password"
                  value={pinataJwt}
                  onChange={(e) => setPinataJwt(e.target.value)}
                  placeholder="eyJhbGciOiJIUzI1NiIs..."
                />
              </label>
            </div>

            <form
              className="form-vertical"
              onSubmit={handleBasicIPFSUpload}
              style={{ marginBottom: "20px" }}
            >
              <input type="file" name="data" onChange={retrieveFile} />
              <button type="submit" className="btn-primary" disabled={loading}>
                Upload directo a IPFS y guardar en userFiles (setFileIPFS)
              </button>
            </form>

            <h4>Documentos subidos a IPFS por esta cuenta:</h4>
            {historialIPFS.length === 0 ? (
              <p>Aún no hay documentos registrados para esta cuenta.</p>
            ) : (
              <table className="ipfs-table">
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>Tipo</th>
                    <th>CID en IPFS</th>
                    <th>Fecha</th>
                    <th>Gateway</th>
                  </tr>
                </thead>
                <tbody>
                  {historialIPFS.map((item, idx) => (
                    <tr key={idx}>
                      <td>#{Number(item.id)}</td>
                      <td>
                        <span className="doc-tag">{item.tipo}</span>
                      </td>
                      <td>
                        <code>{item.cidIPFS}</code>
                      </td>
                      <td>{new Date(Number(item.fecha) * 1000).toLocaleString()}</td>
                      <td>
                        <a
                          href={`${IPFS_GATEWAY_URL}/${item.cidIPFS}`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Ver archivo
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {(statusMsg || loading) && (
          <div className={getStatusClass()}>
            <div className="status-content">
              {loading && <span className="spinner" />}
              <span>{statusMsg || "Procesando transacción en Sepolia / IPFS..."}</span>
            </div>
            {!loading && (
              <button
                type="button"
                className="status-close"
                onClick={() => setStatusMsg("")}
                title="Cerrar aviso"
              >
                ✕
              </button>
            )}
          </div>
        )}
        {lastPinStatus && (
          <div className="status-box success">
            <div className="status-content">{lastPinStatus}</div>
          </div>
        )}

        {ipfsHash && (
          <div className="cid-footer">
            <strong>Último Hash IPFS (CID) en userFiles:</strong>{" "}
            <code>{ipfsHash}</code> —{" "}
            <a
              href={`${IPFS_GATEWAY_URL}/${ipfsHash}`}
              target="_blank"
              rel="noreferrer"
            >
              Abrir en Gateway IPFS Local (8080)
            </a>
          </div>
        )}
      </header>
    </div>
  );
}

export default App;
