import { ethers } from "ethers";

/**
 * Utilidad de Árbol de Merkle 100 % compatible con OpenZeppelin MerkleProof
 * y con _verifyMerkleProof() de PromoEscrowIPFS.sol (pares ordenados, cero dependencias extra).
 */

function hashPair(a, b) {
  return a.toLowerCase() <= b.toLowerCase()
    ? ethers.utils.solidityKeccak256(["bytes32", "bytes32"], [a, b])
    : ethers.utils.solidityKeccak256(["bytes32", "bytes32"], [b, a]);
}

/**
 * Calcula la hoja (leaf) de un código + salt bytes32 exactamente como en Solidity.
 */
export function computePromoLeaf(code, saltBytes32) {
  return ethers.utils.solidityKeccak256(
    ["string", "bytes32"],
    [code, saltBytes32]
  );
}

/**
 * Construye el Árbol de Merkle completo a partir de una lista de hojas bytes32.
 * Devuelve { root, layers, leaves }.
 */
export function buildMerkleTree(leaves) {
  if (!leaves || leaves.length === 0) {
    throw new Error("Se necesita al menos un código para construir el Árbol de Merkle.");
  }

  // Eliminamos duplicados manteniendo orden determinista
  const uniqueLeaves = Array.from(new Set(leaves));
  const layers = [uniqueLeaves];

  while (layers[layers.length - 1].length > 1) {
    const current = layers[layers.length - 1];
    const next = [];
    for (let i = 0; i < current.length; i += 2) {
      if (i + 1 < current.length) {
        next.push(hashPair(current[i], current[i + 1]));
      } else {
        // Nodo impar sube directamente al siguiente nivel
        next.push(current[i]);
      }
    }
    layers.push(next);
  }

  return {
    root: layers[layers.length - 1][0],
    layers,
    leaves: uniqueLeaves,
  };
}

/**
 * Genera la prueba criptográfica (merkleProof) de complejidad O(log N) para una hoja concreta.
 */
export function getMerkleProof(layers, targetLeaf) {
  let index = layers[0].findIndex(
    (l) => l.toLowerCase() === targetLeaf.toLowerCase()
  );
  if (index === -1) {
    throw new Error("El código introducido no existe en el manifiesto de esta campaña.");
  }

  const proof = [];
  for (let level = 0; level < layers.length - 1; level++) {
    const layer = layers[level];
    const isRightNode = index % 2 === 1;
    const pairIndex = isRightNode ? index - 1 : index + 1;

    if (pairIndex < layer.length) {
      proof.push(layer[pairIndex]);
    }
    index = Math.floor(index / 2);
  }

  return proof;
}
