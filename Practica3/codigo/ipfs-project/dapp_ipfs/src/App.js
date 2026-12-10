import React, { useEffect, useState, useCallback } from "react";
import "./App.css";
import { create } from "kubo-rpc-client";
import { ethers } from "ethers";
import { Buffer } from "buffer";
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

const EthLogo = ({ className }) => (
  <svg
    className={className}
    viewBox="0 0 256 417"
    xmlns="http://www.w3.org/2000/svg"
    preserveAspectRatio="xMidYMid"
  >
    <polygon fill="#60A5FA" points="127.9611 0 125.1661 9.5 125.1661 285.168 127.9611 287.958 255.9231 212.32" />
    <polygon fill="#93C5FD" points="127.962 0 0 212.32 127.962 287.959 127.962 154.158" />
    <polygon fill="#818CF8" points="127.9611 312.1866 126.3861 314.1066 126.3861 412.3056 127.9611 416.9066 255.9991 236.5866" />
    <polygon fill="#C4B5FD" points="127.962 416.9052 127.962 312.1852 0 236.5852" />
    <polygon fill="#3B82F6" points="127.9611 287.9577 255.9211 212.3207 127.9611 154.1587" />
    <polygon fill="#6366F1" points="0.0009 212.3208 127.9609 287.9578 127.9609 154.1588" />
  </svg>
);

const ZERO_ADDRESS =
  "0x0000000000000000000000000000000000000000000000000000000000000000";
const SEPOLIA_CHAIN_ID = 11155111;
const TIER_NAMES = ["Bronce (Nivel 0)", "Plata (Nivel 1)", "Oro (Nivel 2)"];

const ROLE_META = {
  STORE_ADMIN: {
    label: "Portal Administrador",
    shortLabel: "Admin Comercio",
    icon: "🏪",
    color: "#f59e0b",
    tabs: [
      { id: "admin_brands", label: "🏷️ Marcas" },
      { id: "admin_pos", label: "🧾 TPVs (Cajas)" },
      { id: "campaigns_list", label: "📋 Campañas" },
      { id: "ipfs", label: "📦 IPFS e Historial" },
    ],
  },
  NOTARY: {
    label: "Portal Notario Auditor",
    shortLabel: "Notario Auditor",
    icon: "⚖️",
    color: "#a78bfa",
    tabs: [
      { id: "notary_rsa", label: "🔑 Clave RSA (RGPD)" },
      { id: "notary_campaign", label: "🌳 Nueva Campaña Merkle" },
      { id: "notary_audit", label: "🔓 Auditoría y Fraude" },
      { id: "campaigns_list", label: "📋 Campañas" },
      { id: "ipfs", label: "📦 IPFS e Historial" },
    ],
  },
  BRAND: {
    label: "Portal Marca Proveedora",
    shortLabel: "Marca Proveedora",
    icon: "🏷️",
    color: "#10b981",
    tabs: [
      { id: "brand_escrow", label: "🏦 Gestión Escrow" },
      { id: "brand_expired", label: "⏳ Campañas Caducadas" },
      { id: "campaigns_list", label: "📋 Campañas" },
      { id: "ipfs", label: "📦 IPFS e Historial" },
    ],
  },
  POS_TERMINAL: {
    label: "Portal TPV — Caja Gadis",
    shortLabel: "TPV / Caja",
    icon: "🧾",
    color: "#f472b6",
    tabs: [
      { id: "tpv_sign", label: "✍️ Firmar Ticket" },
      { id: "campaigns_list", label: "📋 Campañas" },
      { id: "ipfs", label: "📦 IPFS e Historial" },
    ],
  },
  CUSTOMER: {
    label: "Portal del Cliente",
    shortLabel: "Cliente",
    icon: "🛒",
    color: "#60a5fa",
    tabs: [
      { id: "customer_claim", label: "🎁 Canjear Premio" },
      { id: "customer_sbt", label: "🏅 Mis Insignias SBT" },
      { id: "campaigns_list", label: "📋 Campañas" },
      { id: "ipfs", label: "📦 IPFS e Historial" },
    ],
  },
};

const IPFS_LOCAL_API =
  process.env.REACT_APP_IPFS_API_URL || "http://127.0.0.1:5001/api/v0";
const IPFS_REPLICA_API =
  process.env.REACT_APP_IPFS_REPLICA_URL || "http://127.0.0.1:5002/api/v0";
const IPFS_GATEWAY_URL =
  process.env.REACT_APP_IPFS_GATEWAY_URL || "http://127.0.0.1:8080/ipfs";

const shortAddr = (a) => (a ? `${a.slice(0, 6)}...${a.slice(-4)}` : "");

function App() {
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [account, setAccount] = useState("");
  const [chainId, setChainId] = useState(null);
  const [role, setRole] = useState("CUSTOMER");
  const [activeSubTab, setActiveSubTab] = useState("customer_claim");
  const [copiedText, setCopiedText] = useState("");

  const [isBlacklisted, setIsBlacklisted] = useState(false);
  const [storeAdmin, setStoreAdmin] = useState("");
  const [notaryAddress, setNotaryAddress] = useState("");
  const [notaryPubKeyOnChain, setNotaryPubKeyOnChain] = useState("");
  const [ipfsHash, setIpfsHash] = useState("");
  const [file, setFile] = useState(null);
  const [rawArrayBuffer, setRawArrayBuffer] = useState(null);
  const [fileName, setFileName] = useState("");
  const [fileMimeType, setFileMimeType] = useState("");
  const [statusMsg, setStatusMsg] = useState("");
  const [loading, setLoading] = useState(false);

  // Conectividad IPFS y Pinning anti-SPOF
  const [ipfsConnected, setIpfsConnected] = useState(false);
  const [pinataJwt, setPinataJwt] = useState(
    process.env.REACT_APP_PINATA_JWT || ""
  );
  const [enableReplicaPin, setEnableReplicaPin] = useState(false);
  const [lastPinStatus, setLastPinStatus] = useState("");

  // Perfil, SBTs y commits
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

  // Admin
  const [brandToManage, setBrandToManage] = useState("");
  const [posToManage, setPosToManage] = useState("");

  // Cliente
  const [claimCampaignId, setClaimCampaignId] = useState(1);
  const [claimCode, setClaimCode] = useState("OFERTA2026");
  const [claimSalt, setClaimSalt] = useState("SALT123");
  const [claimMetadataCid, setClaimMetadataCid] = useState("");
  const [claimPosSignature, setClaimPosSignature] = useState("");

  // TPV
  const [posCustomerAddr, setPosCustomerAddr] = useState("");
  const [posCode, setPosCode] = useState("OFERTA2026");
  const [posTicketCid, setPosTicketCid] = useState("");
  const [generatedPosSig, setGeneratedPosSig] = useState("");

  // Marca
  const [escrowDepositEth, setEscrowDepositEth] = useState("0.005");
  const [escrowBalanceEth, setEscrowBalanceEth] = useState("0");
  const [reclaimCampaignId, setReclaimCampaignId] = useState(1);

  // Notario
  const [notaryCodesCsv, setNotaryCodesCsv] = useState(
    "OFERTA2026, OFERTA2027, OFERTA2028, OFERTA2029"
  );
  const [notarySalt, setNotarySalt] = useState("SALT123");
  const [notaryBrandAddr, setNotaryBrandAddr] = useState("");
  const [notaryAmountEth, setNotaryAmountEth] = useState("0.0005");
  const [notaryTier, setNotaryTier] = useState(0);
  const [notaryDurationSec, setNotaryDurationSec] = useState(86400);

  // Auditoría
  const [auditCampaignId, setAuditCampaignId] = useState(1);
  const [auditCode, setAuditCode] = useState("OFERTA2026");
  const [auditSalt, setAuditSalt] = useState("SALT123");
  const [auditResult, setAuditResult] = useState(null);

  // Historial y listado completo de campañas
  const [historialIPFS, setHistorialIPFS] = useState([]);
  const [campaignsList, setCampaignsList] = useState([]);
  const [campaignFilter, setCampaignFilter] = useState("all"); // "all" | "active" | "expired"

  const copyToClipboard = (text, label) => {
    navigator.clipboard.writeText(text);
    setCopiedText(label);
    setTimeout(() => setCopiedText(""), 1800);
  };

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
    if (trimmed.startsWith("0x") && trimmed.length === 66) return trimmed;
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
    async (currentAccount, resetSubTab = false) => {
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
            setClaimCampaignId((prev) => (prev > count ? count : prev));
            setAuditCampaignId((prev) => (prev > count ? count : prev));
            setReclaimCampaignId(count);
            const loaded = [];
            for (let i = 1; i <= count; i++) {
              const c = await contract.campaigns(i);
              loaded.push({
                id: i,
                merkleRoot: c.merkleRoot,
                brand: c.brand,
                rewardPerCodeEth: ethers.utils.formatEther(c.rewardPerCode),
                remainingBudgetEth: ethers.utils.formatEther(c.remainingBudget),
                tierRequired: Number(c.tierRequired),
                expirationTimestamp: Number(c.expirationTimestamp),
                isReclaimed: Boolean(c.isReclaimed),
                cidManifiestoIPFS: c.cidManifiestoIPFS,
              });
            }
            setCampaignsList(loaded);
          } else {
            setCampaignsList([]);
          }
        }

        let detectedRole = "CUSTOMER";
        try {
          if (contract.getRoleOf) {
            detectedRole = await contract.getRoleOf(addr);
          }
        } catch (roleErr) {
          console.warn("Aviso detectando rol:", roleErr.message);
        }

        setRole(detectedRole);
        if (resetSubTab && ROLE_META[detectedRole]) {
          setActiveSubTab(ROLE_META[detectedRole].tabs[0].id);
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

  // Login / Cambio de cuenta con MetaMask
  const handleConnectWallet = async (forcePicker = false) => {
    if (!window.ethereum) {
      setStatusMsg("Error: MetaMask no detectado en el navegador.");
      return;
    }
    setLoading(true);
    try {
      if (forcePicker) {
        await window.ethereum.request({
          method: "wallet_requestPermissions",
          params: [{ eth_accounts: {} }],
        });
      }
      const accounts = await window.ethereum.request({
        method: "eth_requestAccounts",
      });
      if (accounts.length > 0) {
        setAccount(accounts[0]);
        setIsLoggedIn(true);
        setStatusMsg("");
        await loadUserData(accounts[0], true);
      }
    } catch (err) {
      setStatusMsg(`Error conectando con MetaMask: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  const handleLogout = () => {
    setIsLoggedIn(false);
    setStatusMsg("");
  };

  const handleSwitchToSepolia = async () => {
    if (!window.ethereum) return;
    try {
      await window.ethereum.request({
        method: "wallet_switchEthereumChain",
        params: [{ chainId: "0xaa36a7" }], // 11155111 = Sepolia
      });
    } catch (err) {
      setStatusMsg(`Error cambiando a Sepolia: ${err.message}`);
    }
  };

  useEffect(() => {
    checkIPFSHealth();

    if (window.ethereum) {
      const handleAccountsChanged = async (accounts) => {
        if (accounts.length > 0) {
          setAccount(accounts[0]);
          setIsLoggedIn(true);
          setStatusMsg(`Sesión cambiada a ${shortAddr(accounts[0])}`);
          await loadUserData(accounts[0], true);
        } else {
          setAccount("");
          setIsLoggedIn(false);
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
        : "📌 Guardado en nodo local Docker (puedes activar réplica 5002 / Pinata en la pestaña IPFS)"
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
  //  ACCIONES ON-CHAIN / OFF-CHAIN
  // ==========================================
  const handleAuthorizeBrand = async (status) => {
    if (!ethers.utils.isAddress(brandToManage)) {
      alert("Introduce una dirección Ethereum válida (0x...) para la Marca.");
      return;
    }
    setLoading(true);
    try {
      setStatusMsg("Confirmando autorización de Marca en Sepolia...");
      const tx = await getContract(true).authorizeBrand(brandToManage, status);
      await tx.wait();
      setStatusMsg(
        status
          ? `✅ Marca ${shortAddr(brandToManage)} autorizada correctamente.`
          : `🚫 Marca ${shortAddr(brandToManage)} revocada.`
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
      setStatusMsg("Confirmando autorización de TPV en Sepolia...");
      const tx = await getContract(true).authorizePosTerminal(
        posToManage,
        status
      );
      await tx.wait();
      setStatusMsg(
        status
          ? `✅ TPV (Caja) ${shortAddr(posToManage)} autorizado correctamente.`
          : `🚫 TPV ${shortAddr(posToManage)} revocado.`
      );
      await loadUserData(account);
    } catch (error) {
      setStatusMsg(`Error: ${error.reason || error.message}`);
    } finally {
      setLoading(false);
    }
  };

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

      setStatusMsg("2/3 Subiendo binario cifrado del ticket a IPFS...");
      const fileCid = await uploadToIPFSNode(
        encryptedBytes,
        `${fileName || "ticket"}.enc`
      );

      const saltBytes32 = toBytes32Salt(claimSalt);
      const leafHash = computePromoLeaf(claimCode, saltBytes32);

      setStatusMsg("3/3 Subiendo envoltorio JSON estructurado a IPFS...");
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
        `🔐 Ticket cifrado (fileCid: ${fileCid}) y JSON subido (metadataCid: ${metadataCid}).`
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
        `🛡️ Commit registrado. Ahora cambia a la cuenta TPV para firmar el ticket y vuelve para reclamar.`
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
        `1/2 Descargando Manifiesto Merkle desde IPFS y calculando merkleProof O(log N)...`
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
        `🎉🌳 ¡Premio Merkle canjeado (Campaña #${claimCampaignId})! Has recibido ETH, +100 pts y tu Insignia SBT ERC-1155.`
      );
      await loadUserData(account);
    } catch (error) {
      setStatusMsg(`Error en el canje Merkle: ${error.reason || error.message}`);
    } finally {
      setLoading(false);
    }
  };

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
        `✅ Protección SBT verificada: el contrato bloqueó la transferencia -> "${
          error.reason || error.message
        }"`
      );
    } finally {
      setLoading(false);
    }
  };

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
        `✍️ Ticket firmado por el TPV (${shortAddr(account)}). Firma guardada automáticamente para el Cliente.`
      );
    } catch (error) {
      setStatusMsg(`Error firmando ticket en TPV: ${error.message}`);
    } finally {
      setLoading(false);
    }
  };

  const handleDepositEscrow = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      setStatusMsg(`Depositando ${escrowDepositEth} ETH en Escrow...`);
      const tx = await getContract(true).depositEscrow({
        value: ethers.utils.parseEther(escrowDepositEth),
      });
      await tx.wait();
      setStatusMsg(`✅ ¡Depósito de ${escrowDepositEth} ETH en Escrow completado!`);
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
      setStatusMsg("Retirando saldo sobrante del Escrow...");
      const tx = await getContract(true).withdrawUnusedEscrow();
      await tx.wait();
      setStatusMsg("✅ ¡Fondos sobrantes de Escrow retirados correctamente!");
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
        `✅ ¡Presupuesto no canjeado de la Campaña #${reclaimCampaignId} devuelto a tu wallet!`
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

  const handleGenerateAndPublishNotaryKey = async () => {
    setLoading(true);
    try {
      setStatusMsg("Generando par RSA-OAEP (2048 bits) en el navegador...");
      const { pubKeyBase64 } = await generateNotaryKeyPair();
      setStatusMsg("Publicando clave pública RSA del Notario en Sepolia...");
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
        `3/3 Registrando Merkle Root (${root.slice(0, 14)}...) en Sepolia...`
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
        `🌳 ¡Campaña Merkle registrada! ${leaves.length} códigos en 1 raíz | Manifiesto IPFS: ${cidManifiesto}`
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

      setStatusMsg(
        "Descargando JSON de metadatos y descifrando ticket con RSA-OAEP + AES-256-GCM..."
      );
      const decrypted = await decryptTicketAsNotary(
        rec.ticketCid,
        IPFS_GATEWAY_URL
      );

      setAuditResult({
        campaignId: cId,
        leafHash,
        winner: rec.winner,
        isFraudulent: rec.fraudulent,
        metadataCid: rec.ticketCid,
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
        `Sancionando fraude en Campaña #${auditResult.campaignId}: degradando Tier, quemando SBT y añadiendo a blacklisted...`
      );
      const tx = await getContract(true).flagFraudulentMerkleTicket(
        auditResult.campaignId,
        auditResult.leafHash
      );
      await tx.wait();
      setAuditResult({ ...auditResult, isFraudulent: true });
      setStatusMsg(
        `🚨 Fraude sancionado: -100 pts, SBT quemado (burn) y cuenta ${shortAddr(
          auditResult.winner
        )} añadida a blacklisted.`
      );
      await loadUserData(account);
    } catch (error) {
      setStatusMsg(`Error marcando fraude: ${error.reason || error.message}`);
    } finally {
      setLoading(false);
    }
  };

  const handleBasicIPFSUpload = async (e) => {
    e.preventDefault();
    if (!file) {
      alert("Selecciona un archivo primero.");
      return;
    }
    setLoading(true);
    try {
      setStatusMsg("Subiendo archivo a IPFS y registrando en Sepolia...");
      const cid = await uploadToIPFSNode(file, fileName || "archivo.bin");
      const tx = await getContract(true).setFileIPFS(cid);
      await tx.wait();
      setIpfsHash(cid);
      setStatusMsg(`✅ Archivo guardado en IPFS y Ethereum con CID: ${cid}`);
      await loadUserData(account);
    } catch (error) {
      setStatusMsg(`Error: ${error.reason || error.message}`);
    } finally {
      setLoading(false);
    }
  };

  const roleInfo = ROLE_META[role] || ROLE_META.CUSTOMER;
  const isSepolia = chainId === SEPOLIA_CHAIN_ID;
  const progressPct = Math.min(100, Math.round((userProfile.points / 500) * 100));

  const getStatusClass = () => {
    if (loading) return "status-box loading";
    const lower = statusMsg.toLowerCase();
    if (lower.startsWith("error") || lower.includes("error "))
      return "status-box error";
    if (
      statusMsg.includes("✅") ||
      statusMsg.includes("🎉") ||
      statusMsg.includes("🔓") ||
      statusMsg.includes("🔑") ||
      statusMsg.includes("🌳") ||
      statusMsg.includes("🛡️") ||
      statusMsg.includes("✍️") ||
      statusMsg.includes("🔐") ||
      statusMsg.includes("¡")
    ) {
      return "status-box success";
    }
    return "status-box";
  };

  // ==========================================
  //  PANTALLA DE LOGIN WEB3 (SI NO HAY SESIÓN)
  // ==========================================
  if (!isLoggedIn) {
    return (
      <div className="App">
        <div className="App-header login-screen">
          <div className="login-card">
            <EthLogo className="login-logo" />
            <h1 className="login-title">PromoEscrowLoyalty + IPFS</h1>
            <p className="login-subtitle">
              Plataforma descentralizada de promociones en supermercado con custodia
              Escrow, privacidad RGPD, firma en TPV e insignias Soulbound Token.
            </p>

            <div className="feature-chips">
              <span className="chip">🌳 Árbol de Merkle</span>
              <span className="chip">🔐 Cifrado AES-256-GCM + RSA</span>
              <span className="chip">🛡️ Commit-Reveal</span>
              <span className="chip">🧾 Firma TPV (ecrecover)</span>
              <span className="chip">🏅 SBT ERC-1155</span>
            </div>

            <button
              type="button"
              className="btn-primary btn-login"
              onClick={() => handleConnectWallet(false)}
              disabled={loading}
            >
              {loading ? "Conectando con MetaMask..." : "🦊 Iniciar Sesión con MetaMask"}
            </button>

            <div className="login-status-row">
              <span>
                {ipfsConnected
                  ? "🟢 Nodo IPFS Local 5001 (CORS seguro)"
                  : "🔴 Nodo IPFS Local desconectado"}
              </span>
              <span>🌐 Red objetivo: Ethereum Sepolia</span>
            </div>

            <p className="login-hint">
              La plataforma detectará automáticamente tu rol on-chain (
              <strong>Admin</strong>, <strong>Notario</strong>,{" "}
              <strong>Marca</strong>, <strong>TPV</strong> o{" "}
              <strong>Cliente</strong>) y abrirá tu portal dedicado.
            </p>
          </div>
        </div>
      </div>
    );
  }

  // ==========================================
  //  PORTAL PRINCIPAL SEGÚN EL ROL LOGUEADO
  // ==========================================
  return (
    <div className="App">
      <div className="App-header">
        {/* Barra Superior Compacta */}
        <nav className="navbar">
          <div className="nav-brand">
            <EthLogo className="App-logo-small" />
            <div>
              <h2>PromoEscrowLoyalty</h2>
              <span
                className="portal-label"
                style={{ color: roleInfo.color }}
              >
                {roleInfo.icon} {roleInfo.label}
              </span>
            </div>
          </div>

          <div className="nav-actions">
            {isSepolia ? (
              <span className="nav-pill">🟢 Sepolia</span>
            ) : (
              <button
                type="button"
                className="nav-pill"
                style={{
                  cursor: "pointer",
                  borderColor: "#f59e0b",
                  color: "#fde68a",
                }}
                onClick={handleSwitchToSepolia}
              >
                ⚠️ Red {chainId || "?"} — Cambiar a Sepolia
              </button>
            )}
            <span className="nav-pill">
              {ipfsConnected ? "🟢 IPFS 5001" : "🔴 IPFS"}
            </span>
            <button
              type="button"
              className="nav-wallet-btn"
              onClick={() => copyToClipboard(account, "wallet")}
              title="Copiar dirección"
            >
              <code>{shortAddr(account)}</code>
              <span>{copiedText === "wallet" ? "✓" : "📋"}</span>
            </button>
            <button
              type="button"
              className="btn-ghost"
              onClick={() => handleConnectWallet(true)}
            >
              🔄 Cambiar Cuenta
            </button>
            <button
              type="button"
              className="btn-ghost btn-logout"
              onClick={handleLogout}
            >
              🚪 Salir
            </button>
          </div>
        </nav>

        {/* Tarjetas KPI específicas del Rol */}
        <div className="kpi-grid">
          {role === "CUSTOMER" && (
            <>
              <div className="kpi-card">
                <span className="kpi-label">Categoría (Tier)</span>
                <strong className="kpi-value">
                  {TIER_NAMES[userProfile.tier] || "Bronce"}
                </strong>
              </div>
              <div className="kpi-card">
                <span className="kpi-label">Puntos de Fidelidad</span>
                <strong className="kpi-value">{userProfile.points} pts</strong>
                <div className="progress-track">
                  <div
                    className="progress-fill"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
                <small className="kpi-sub">
                  Plata: 200 pts · Oro: 500 pts
                </small>
              </div>
              <div className="kpi-card">
                <span className="kpi-label">Insignias SBT Activas</span>
                <div className="sbt-mini-row">
                  <span className={userSBTs.bronze ? "sbt-mini on" : "sbt-mini"}>
                    🥉
                  </span>
                  <span className={userSBTs.silver ? "sbt-mini on" : "sbt-mini"}>
                    🥈
                  </span>
                  <span className={userSBTs.gold ? "sbt-mini on" : "sbt-mini"}>
                    🥇
                  </span>
                </div>
                {isBlacklisted && (
                  <small style={{ color: "#fb7185", fontWeight: 700 }}>
                    🚨 CUENTA EN LISTA NEGRA
                  </small>
                )}
              </div>
            </>
          )}

          {role === "BRAND" && (
            <>
              <div className="kpi-card">
                <span className="kpi-label">Saldo Escrow Disponible</span>
                <strong className="kpi-value">{escrowBalanceEth} ETH</strong>
              </div>
              <div className="kpi-card">
                <span className="kpi-label">Campañas Merkle Totales</span>
                <strong className="kpi-value">{totalCampaigns}</strong>
              </div>
            </>
          )}

          {role === "NOTARY" && (
            <>
              <div className="kpi-card">
                <span className="kpi-label">Clave Pública RSA (RGPD)</span>
                <strong className="kpi-value">
                  {notaryPubKeyOnChain ? "✅ Publicada" : "⏳ Pendiente"}
                </strong>
              </div>
              <div className="kpi-card">
                <span className="kpi-label">Clave Privada Local</span>
                <strong className="kpi-value">
                  {hasLocalNotaryPrivateKey() ? "✅ Lista" : "❌ No generada"}
                </strong>
              </div>
              <div className="kpi-card">
                <span className="kpi-label">Campañas Registradas</span>
                <strong className="kpi-value">{totalCampaigns}</strong>
              </div>
            </>
          )}

          {(role === "STORE_ADMIN" || role === "POS_TERMINAL") && (
            <>
              <div className="kpi-card">
                <span className="kpi-label">Rol Activo Verificado</span>
                <strong className="kpi-value" style={{ color: roleInfo.color }}>
                  {roleInfo.icon} {roleInfo.shortLabel}
                </strong>
              </div>
              <div className="kpi-card">
                <span className="kpi-label">Campañas Merkle en Cadena</span>
                <strong className="kpi-value">{totalCampaigns}</strong>
              </div>
            </>
          )}
        </div>

        {/* Sub-pestañas EXCLUSIVAS del Rol Conectado */}
        <div className="tabs">
          {roleInfo.tabs.map((tab) => (
            <button
              key={tab.id}
              className={
                activeSubTab === tab.id ? "tab-btn active" : "tab-btn"
              }
              onClick={() => {
                setActiveSubTab(tab.id);
                if (tab.id === "ipfs" || tab.id === "campaigns_list") {
                  loadUserData(account);
                  checkIPFSHealth();
                }
              }}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* ================= ADMIN ================= */}
        {activeSubTab === "admin_brands" && (
          <div className="card">
            <h3>🏷️ Autorizar / Revocar Marcas Proveedoras</h3>
            <p className="card-desc">
              Solo las direcciones autorizadas por <code>storeAdmin</code> pueden
              depositar fondos en Escrow y financiar campañas promocionales.
            </p>
            <div className="form-vertical">
              <label>
                Dirección Ethereum de la Marca:
                <input
                  type="text"
                  value={brandToManage}
                  onChange={(e) => setBrandToManage(e.target.value)}
                  placeholder="0x... (Wallet de la Marca)"
                />
              </label>
              <div className="btn-row">
                <button
                  type="button"
                  className="btn-primary"
                  disabled={loading}
                  onClick={() => handleAuthorizeBrand(true)}
                >
                  ✅ Autorizar Marca
                </button>
                <button
                  type="button"
                  className="btn-primary btn-danger"
                  disabled={loading}
                  onClick={() => handleAuthorizeBrand(false)}
                >
                  🚫 Revocar Marca
                </button>
              </div>
            </div>
          </div>
        )}

        {activeSubTab === "admin_pos" && (
          <div className="card">
            <h3>🧾 Autorizar / Revocar Terminales TPV (Cajas Gadis)</h3>
            <p className="card-desc">
              Autoriza las wallets de las cajas físicas cuya firma digital (
              <code>ecrecover</code>) certificará la autenticidad de cada ticket.
            </p>
            <div className="form-vertical">
              <label>
                Dirección Ethereum del TPV:
                <input
                  type="text"
                  value={posToManage}
                  onChange={(e) => setPosToManage(e.target.value)}
                  placeholder="0x... (Wallet del TPV)"
                />
              </label>
              <div className="btn-row">
                <button
                  type="button"
                  className="btn-primary"
                  disabled={loading}
                  onClick={() => handleAuthorizePos(true)}
                >
                  ✅ Autorizar TPV
                </button>
                <button
                  type="button"
                  className="btn-primary btn-danger"
                  disabled={loading}
                  onClick={() => handleAuthorizePos(false)}
                >
                  🚫 Revocar TPV
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ================= CLIENTE ================= */}
        {activeSubTab === "customer_claim" && (
          <div className="card">
            <h3>🎁 Canjear Código Promocional</h3>
            {isBlacklisted && (
              <div className="role-warning danger-alert">
                🚨 Esta wallet está en la lista negra por fraude detectado por el
                Notario y no puede reclamar premios.
              </div>
            )}

            <div className="stepper">
              <div className={claimMetadataCid ? "step-item done" : "step-item"}>
                <span className="step-dot">{claimMetadataCid ? "✓" : "1"}</span>
                Ticket AES-GCM en IPFS
              </div>
              <div
                className={currentCommitHash ? "step-item done" : "step-item"}
              >
                <span className="step-dot">{currentCommitHash ? "✓" : "2"}</span>
                Commit Anti Front-Running
              </div>
              <div
                className={claimPosSignature ? "step-item done" : "step-item"}
              >
                <span className="step-dot">{claimPosSignature ? "✓" : "3"}</span>
                Firma TPV + Canje Merkle
              </div>
            </div>

            <form className="form-vertical" onSubmit={handleClaimMerkleReward}>
              <div className="grid-3">
                <label>
                  Campaña Merkle:
                  <input
                    type="number"
                    min="1"
                    value={claimCampaignId}
                    onChange={(e) => setClaimCampaignId(e.target.value)}
                  />
                </label>
                <label>
                  Código Promocional:
                  <input
                    type="text"
                    value={claimCode}
                    onChange={(e) => setClaimCode(e.target.value)}
                  />
                </label>
                <label>
                  Salt Secreto:
                  <input
                    type="text"
                    value={claimSalt}
                    onChange={(e) => setClaimSalt(e.target.value)}
                  />
                </label>
              </div>

              <div className="section-block">
                <h4>Paso 1 — Privacidad RGPD: Cifrar Ticket y Subir JSON a IPFS</h4>
                <input type="file" name="ticket" onChange={retrieveFile} />
                <button
                  type="button"
                  className="btn-primary"
                  disabled={loading || !notaryPubKeyOnChain || isBlacklisted}
                  onClick={handleEncryptAndUploadTicket}
                >
                  🔐 Cifrar Ticket (AES-256-GCM) y Subir JSON a IPFS
                </button>
                {claimMetadataCid && (
                  <small style={{ color: "#6ee7b7" }}>
                    JSON Metadata CID: <code>{claimMetadataCid}</code>
                  </small>
                )}
              </div>

              <div className="section-block">
                <h4>Paso 2 — Anti Front-Running: Commit Ciego</h4>
                <button
                  type="button"
                  className="btn-primary btn-purple"
                  disabled={loading || isBlacklisted}
                  onClick={handleCommitClaim}
                >
                  🛡️ Enviar Commit Seguro (commitClaim)
                </button>
                {currentCommitHash && (
                  <small style={{ color: "#c4b5fd" }}>
                    Commit activo en bloque #{currentCommitBlock}:{" "}
                    <code>{currentCommitHash.slice(0, 18)}...</code>
                  </small>
                )}
              </div>

              <div className="section-block">
                <h4>Paso 3 — Validar Firma del TPV y Reclamar Premio + SBT</h4>
                <label>
                  CID JSON del Ticket:
                  <input
                    type="text"
                    value={claimMetadataCid}
                    onChange={(e) => setClaimMetadataCid(e.target.value)}
                    placeholder="Qm... (generado en Paso 1)"
                  />
                </label>
                <label>
                  Firma Digital del TPV (<code>_posSignature</code>):
                  <input
                    type="text"
                    value={claimPosSignature}
                    onChange={(e) => setClaimPosSignature(e.target.value)}
                    placeholder="0x... (cambia a cuenta TPV para firmarlo)"
                  />
                </label>
                <button
                  type="submit"
                  className="btn-primary btn-emerald"
                  disabled={loading || isBlacklisted}
                >
                  🎉🌳 Calcular MerkleProof y Reclamar Premio + SBT
                </button>
              </div>
            </form>
          </div>
        )}

        {activeSubTab === "customer_sbt" && (
          <div className="card">
            <h3>🏅 Mis Insignias Soulbound Tokens (ERC-1155 Intransferibles)</h3>
            <p className="card-desc">
              Tus insignias de fidelidad están vinculadas de forma permanente a tu
              wallet y no pueden venderse ni transferirse. URI IPFS:{" "}
              <code>{sbtUri || "ipfs://promoescrow-sbt/{id}.json"}</code>
            </p>

            <div className="sbt-gallery">
              <div
                className={
                  userSBTs.bronze ? "sbt-card owned-bronze" : "sbt-card locked"
                }
              >
                <div className="sbt-medal">🥉</div>
                <h4>SBT Bronce (#1)</h4>
                <p>Nivel 0 · ≥ 100 pts</p>
                <span className="sbt-state">
                  {userSBTs.bronze ? "✓ Desbloqueada" : "🔒 Bloqueada"}
                </span>
              </div>
              <div
                className={
                  userSBTs.silver ? "sbt-card owned-silver" : "sbt-card locked"
                }
              >
                <div className="sbt-medal">🥈</div>
                <h4>SBT Plata (#2)</h4>
                <p>Nivel 1 · ≥ 200 pts</p>
                <span className="sbt-state">
                  {userSBTs.silver ? "✓ Desbloqueada" : "🔒 Bloqueada"}
                </span>
              </div>
              <div
                className={
                  userSBTs.gold ? "sbt-card owned-gold" : "sbt-card locked"
                }
              >
                <div className="sbt-medal">🥇</div>
                <h4>SBT Oro (#3)</h4>
                <p>Nivel 2 · ≥ 500 pts</p>
                <span className="sbt-state">
                  {userSBTs.gold ? "✓ Desbloqueada" : "🔒 Bloqueada"}
                </span>
              </div>
            </div>

            <button
              type="button"
              className="btn-primary btn-purple"
              style={{ width: "100%", marginTop: "18px" }}
              disabled={loading}
              onClick={handleTestSbtTransfer}
            >
              🧪 Probar Transferencia SBT a otra Wallet (debe revertir)
            </button>
          </div>
        )}

        {/* ================= TPV ================= */}
        {activeSubTab === "tpv_sign" && (
          <div className="card">
            <h3>🧾 Simulador TPV / Caja Gadis (Firma ECDSA)</h3>
            <p className="card-desc">
              Certifica criptográficamente el ticket del cliente mediante{" "}
              <code>signMessage</code>. El Smart Contract verificará esta firma
              con <code>ecrecover</code> antes de pagar el premio.
            </p>
            <form className="form-vertical" onSubmit={handlePosSignTicket}>
              <label>
                Wallet del Cliente:
                <input
                  type="text"
                  value={posCustomerAddr}
                  onChange={(e) => setPosCustomerAddr(e.target.value)}
                  placeholder="0x..."
                />
              </label>
              <label>
                Código Promocional:
                <input
                  type="text"
                  value={posCode}
                  onChange={(e) => setPosCode(e.target.value)}
                />
              </label>
              <label>
                CID JSON del Ticket en IPFS (<code>metadataCid</code>):
                <input
                  type="text"
                  value={posTicketCid}
                  onChange={(e) => setPosTicketCid(e.target.value)}
                  placeholder="Qm..."
                />
              </label>
              <button type="submit" className="btn-primary" disabled={loading}>
                ✍️ Firmar Ticket con Clave del TPV (sin gas)
              </button>
            </form>
            {generatedPosSig && (
              <div className="audit-box" style={{ marginTop: "16px" }}>
                <strong>Firma ECDSA generada (lista para el Cliente):</strong>
                <p>
                  <code>{generatedPosSig}</code>
                </p>
              </div>
            )}
          </div>
        )}

        {/* ================= MARCA ================= */}
        {activeSubTab === "brand_escrow" && (
          <div className="card">
            <h3>🏦 Gestión de Fondos en Custodia (Escrow)</h3>
            <p className="card-desc">
              Deposita ETH en el contrato para respaldar tus campañas Merkle o
              retira el saldo sobrante no comprometido.
            </p>
            <form className="form-vertical" onSubmit={handleDepositEscrow}>
              <label>
                Importe a depositar (ETH):
                <input
                  type="number"
                  step="0.0001"
                  value={escrowDepositEth}
                  onChange={(e) => setEscrowDepositEth(e.target.value)}
                />
              </label>
              <button type="submit" className="btn-primary" disabled={loading}>
                💰 Depositar Fondos en Escrow (depositEscrow)
              </button>
            </form>
            <hr className="divider" />
            <button
              type="button"
              className="btn-primary btn-danger"
              style={{ width: "100%" }}
              onClick={handleWithdrawEscrow}
              disabled={loading || Number(escrowBalanceEth) <= 0}
            >
              💸 Retirar Saldo Escrow No Asignado (withdrawUnusedEscrow)
            </button>
          </div>
        )}

        {activeSubTab === "brand_expired" && (
          <div className="card">
            <h3>⏳ Recuperar Fondos de Campañas Caducadas</h3>
            <p className="card-desc">
              Una vez superado el <code>expirationTimestamp</code> de una campaña
              Merkle, puedes recuperar automáticamente el presupuesto no canjeado.
            </p>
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
                className="btn-primary btn-amber"
                disabled={loading}
              >
                ⏳ Recuperar ETH Sobrantes (reclaimExpiredCampaignFunds)
              </button>
            </form>
          </div>
        )}

        {/* ================= NOTARIO ================= */}
        {activeSubTab === "notary_rsa" && (
          <div className="card">
            <h3>🔑 Gestión de Clave Pública RSA-OAEP (Privacidad RGPD)</h3>
            <p className="card-desc">
              Genera un par de claves RSA-OAEP (2048 bits) en tu navegador y
              publica la clave pública en Sepolia para que los clientes cifren sus
              tickets con AES-256-GCM antes de subirlos a IPFS.
            </p>
            <button
              type="button"
              className="btn-primary btn-purple"
              style={{ width: "100%" }}
              disabled={loading}
              onClick={handleGenerateAndPublishNotaryKey}
            >
              🔑 Generar Par RSA-OAEP y Publicar Clave Pública On-Chain
            </button>
          </div>
        )}

        {activeSubTab === "notary_campaign" && (
          <div className="card">
            <h3>🌳 Registrar Nueva Campaña Masiva (Árbol de Merkle)</h3>
            <p className="card-desc">
              Condensa todos los códigos en una sola raíz de 32 bytes (
              <code>merkleRoot</code>) y sube el Acta + Manifiesto JSON a IPFS.
            </p>
            <form
              className="form-vertical"
              onSubmit={handleRegisterMerkleCampaign}
            >
              <label>
                Códigos Premiados (separados por comas):
                <input
                  type="text"
                  value={notaryCodesCsv}
                  onChange={(e) => setNotaryCodesCsv(e.target.value)}
                />
              </label>
              <div className="grid-2">
                <label>
                  Salt Secreto:
                  <input
                    type="text"
                    value={notarySalt}
                    onChange={(e) => setNotarySalt(e.target.value)}
                  />
                </label>
                <label>
                  Premio por código (ETH):
                  <input
                    type="number"
                    step="0.0001"
                    value={notaryAmountEth}
                    onChange={(e) => setNotaryAmountEth(e.target.value)}
                  />
                </label>
              </div>
              <label>
                Dirección de la Marca autorizada:
                <input
                  type="text"
                  value={notaryBrandAddr}
                  onChange={(e) => setNotaryBrandAddr(e.target.value)}
                  placeholder="0x..."
                />
              </label>
              <div className="grid-2">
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
                  Caducidad de la Campaña:
                  <select
                    value={notaryDurationSec}
                    onChange={(e) => setNotaryDurationSec(Number(e.target.value))}
                  >
                    <option value={120}>En 2 minutos (demo caducidad)</option>
                    <option value={3600}>En 1 hora</option>
                    <option value={86400}>En 24 horas</option>
                    <option value={2592000}>En 30 días</option>
                  </select>
                </label>
              </div>
              <label>
                Acta Notarial / Bases Legales (IPFS):
                <input type="file" name="acta" onChange={retrieveFile} />
              </label>
              <button type="submit" className="btn-primary" disabled={loading}>
                🌳 Generar Merkle Root, Subir a IPFS y Registrar Campaña
              </button>
            </form>
          </div>
        )}

        {activeSubTab === "notary_audit" && (
          <div className="card">
            <h3>🔓 Auditoría RGPD (Descifrar Ticket) y Sanción Antifraude</h3>
            <p className="card-desc">
              Descifra en tu navegador el ticket cifrado con AES-256-GCM usando tu
              clave privada RSA. Si detectas fraude, sanciona la cuenta quemando
              su SBT e incluyéndola en lista negra.
            </p>
            <div className="form-vertical">
              <div className="grid-3">
                <label>
                  Campaña:
                  <input
                    type="number"
                    min="1"
                    value={auditCampaignId}
                    onChange={(e) => setAuditCampaignId(e.target.value)}
                  />
                </label>
                <label>
                  Código:
                  <input
                    type="text"
                    value={auditCode}
                    onChange={(e) => setAuditCode(e.target.value)}
                  />
                </label>
                <label>
                  Salt:
                  <input
                    type="text"
                    value={auditSalt}
                    onChange={(e) => setAuditSalt(e.target.value)}
                  />
                </label>
              </div>
              <button
                type="button"
                className="btn-primary"
                disabled={loading}
                onClick={handleAuditAndDecryptMerkle}
              >
                🔓 Consultar y Descifrar Ticket (RSA-OAEP + AES-256-GCM)
              </button>
            </div>

            {auditResult && (
              <div className="audit-box">
                <p>
                  <strong>Campaña:</strong> #{auditResult.campaignId} ·{" "}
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
                  <strong>Estado:</strong>{" "}
                  {auditResult.isFraudulent
                    ? "🚨 MARCADO COMO FRAUDE"
                    : "✅ Sin sanción"}
                </p>
                {auditResult.textPreview && (
                  <pre className="ticket-preview">{auditResult.textPreview}</pre>
                )}
                <div className="btn-row" style={{ marginTop: "12px" }}>
                  <a
                    href={auditResult.downloadUrl}
                    download={
                      auditResult.metadata.fileName || "ticket_descifrado"
                    }
                    className="btn-primary"
                    style={{ textDecoration: "none", textAlign: "center" }}
                  >
                    ⬇️ Descargar Ticket Descifrado
                  </a>
                  <button
                    type="button"
                    className="btn-primary btn-danger"
                    disabled={loading || auditResult.isFraudulent}
                    onClick={handleFlagFraudMerkle}
                  >
                    🚨 Marcar Fraude (Burn SBT + Blacklist)
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ================= LISTADO DE CAMPAÑAS (ACTIVAS Y CADUCADAS) ================= */}
        {activeSubTab === "campaigns_list" && (
          <div className="card">
            <h3>📋 Explorador de Campañas Merkle ({campaignsList.length} en total)</h3>
            <p className="card-desc">
              Consulta en tiempo real todas las campañas registradas on-chain en
              Sepolia, su presupuesto restante en Escrow, fecha de caducidad y
              manifiesto en IPFS.
            </p>
            <div className="btn-row" style={{ marginBottom: "16px" }}>
              <button
                type="button"
                className={campaignFilter === "all" ? "tab-btn active" : "tab-btn"}
                onClick={() => setCampaignFilter("all")}
              >
                Todas ({campaignsList.length})
              </button>
              <button
                type="button"
                className={campaignFilter === "active" ? "tab-btn active" : "tab-btn"}
                onClick={() => setCampaignFilter("active")}
              >
                🟢 Activas (
                {
                  campaignsList.filter(
                    (c) =>
                      !c.isReclaimed &&
                      Number(c.remainingBudgetEth) > 0 &&
                      Date.now() / 1000 <= c.expirationTimestamp
                  ).length
                }
                )
              </button>
              <button
                type="button"
                className={campaignFilter === "expired" ? "tab-btn active" : "tab-btn"}
                onClick={() => setCampaignFilter("expired")}
              >
                ⏳ Caducadas / Cerradas (
                {
                  campaignsList.filter(
                    (c) =>
                      c.isReclaimed ||
                      Number(c.remainingBudgetEth) <= 0 ||
                      Date.now() / 1000 > c.expirationTimestamp
                  ).length
                }
                )
              </button>
            </div>

            {campaignsList.length === 0 ? (
              <p className="card-desc">Aún no hay campañas registradas.</p>
            ) : (
              <table className="ipfs-table">
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>Estado</th>
                    <th>Marca</th>
                    <th>Premio</th>
                    <th>Restante</th>
                    <th>Caducidad</th>
                    <th>Manifiesto</th>
                  </tr>
                </thead>
                <tbody>
                  {campaignsList
                    .filter((c) => {
                      const isActive =
                        !c.isReclaimed &&
                        Number(c.remainingBudgetEth) > 0 &&
                        Date.now() / 1000 <= c.expirationTimestamp;
                      if (campaignFilter === "active") return isActive;
                      if (campaignFilter === "expired") return !isActive;
                      return true;
                    })
                    .map((c) => {
                      const expired = Date.now() / 1000 > c.expirationTimestamp;
                      let stateBadge = "🟢 Activa";
                      let badgeStyle = {
                        background: "rgba(16,185,129,0.2)",
                        color: "#6ee7b7",
                        borderColor: "rgba(16,185,129,0.45)",
                      };
                      if (c.isReclaimed) {
                        stateBadge = "💸 Recuperada";
                        badgeStyle = {
                          background: "rgba(148,163,184,0.18)",
                          color: "#cbd5e1",
                          borderColor: "rgba(148,163,184,0.35)",
                        };
                      } else if (expired) {
                        stateBadge = "⏳ Caducada";
                        badgeStyle = {
                          background: "rgba(245,158,11,0.2)",
                          color: "#fde68a",
                          borderColor: "rgba(245,158,11,0.45)",
                        };
                      } else if (Number(c.remainingBudgetEth) <= 0) {
                        stateBadge = "✅ Agotada";
                      }
                      return (
                        <tr key={c.id}>
                          <td><strong>#{c.id}</strong></td>
                          <td>
                            <span className="doc-tag" style={badgeStyle}>
                              {stateBadge}
                            </span>
                          </td>
                          <td><code>{shortAddr(c.brand)}</code></td>
                          <td>{c.rewardPerCodeEth} ETH</td>
                          <td>{c.remainingBudgetEth} ETH</td>
                          <td>
                            {new Date(c.expirationTimestamp * 1000).toLocaleString()}
                          </td>
                          <td>
                            <a
                              href={`${IPFS_GATEWAY_URL}/${c.cidManifiestoIPFS}`}
                              target="_blank"
                              rel="noreferrer"
                            >
                              IPFS ↗
                            </a>
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            )}
          </div>
        )}

        {/* ================= IPFS E HISTORIAL (COMÚN) ================= */}
        {activeSubTab === "ipfs" && (
          <div className="card">
            <h3>📦 IPFS (CORS Seguro / Anti-SPOF) e Historial de Auditoría</h3>
            <div className="pinning-box">
              <strong>Mitigación de SPOF (Pinning Distribuido):</strong>
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={enableReplicaPin}
                  onChange={(e) => setEnableReplicaPin(e.target.checked)}
                />
                Replicar automáticamente en segundo nodo Docker (Notario, puerto
                5002)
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
                📤 Subida directa a IPFS (setFileIPFS)
              </button>
            </form>

            <h4>Documentos registrados por esta cuenta:</h4>
            {historialIPFS.length === 0 ? (
              <p className="card-desc">
                Aún no hay documentos registrados para esta cuenta.
              </p>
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
                      <td>
                        {new Date(Number(item.fecha) * 1000).toLocaleString()}
                      </td>
                      <td>
                        <a
                          href={`${IPFS_GATEWAY_URL}/${item.cidIPFS}`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Abrir ↗
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {/* Banners de Feedback */}
        {(statusMsg || loading) && (
          <div className={getStatusClass()}>
            <div className="status-content">
              {loading && <span className="spinner" />}
              <span>
                {statusMsg || "Procesando transacción en Sepolia / IPFS..."}
              </span>
            </div>
            {!loading && (
              <button
                type="button"
                className="status-close"
                onClick={() => setStatusMsg("")}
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
            <strong>Último CID en userFiles:</strong> <code>{ipfsHash}</code> —{" "}
            <a
              href={`${IPFS_GATEWAY_URL}/${ipfsHash}`}
              target="_blank"
              rel="noreferrer"
            >
              Abrir en Gateway Local (8080) ↗
            </a>
          </div>
        )}
      </div>
    </div>
  );
}

export default App;
