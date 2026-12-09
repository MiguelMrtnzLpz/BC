#!/usr/bin/env bash
# ==============================================================================
# Script de configuración segura de nodos IPFS Kubo (Trabajo Tutelado - Nivel 1)
# - Usa docker run nativo (compatible con Kali/Linux sin requerir docker compose v2).
# - Restringe Access-Control-Allow-Origin ESTRICTAMENTE a ["http://localhost:3000"].
# - Levanta dos nodos persistentes (Supermercado 5001 y Notario 5002) para mitigar SPOF.
# ==============================================================================

set -e

echo "[1/3] Levantando dos nodos IPFS Kubo con volúmenes persistentes..."
docker rm -f ipfs_host ipfs_notario 2>/dev/null || true
mkdir -p "$PWD/ipfs-data-supermercado" "$PWD/ipfs-data-notario"

docker run -d --name ipfs_host \
  -v "$PWD/ipfs-data-supermercado:/data/ipfs" \
  -p 4001:4001 -p 127.0.0.1:5001:5001 -p 127.0.0.1:8080:8080 \
  ipfs/kubo:latest

docker run -d --name ipfs_notario \
  -v "$PWD/ipfs-data-notario:/data/ipfs" \
  -p 4002:4001 -p 127.0.0.1:5002:5001 -p 127.0.0.1:8081:8080 \
  ipfs/kubo:latest

sleep 5

echo "[2/3] Aplicando CORS estricto (solo http://localhost:3000) en ambos nodos..."
for CONTAINER in ipfs_host ipfs_notario; do
  docker exec "$CONTAINER" ipfs config --json API.HTTPHeaders.Access-Control-Allow-Origin '["http://localhost:3000"]'
  docker exec "$CONTAINER" ipfs config --json API.HTTPHeaders.Access-Control-Allow-Methods '["PUT","POST","GET"]'
done

docker restart ipfs_host ipfs_notario
sleep 3

echo "[3/3] Verificando configuración CORS aplicada en ipfs_host:"
docker exec ipfs_host ipfs config API.HTTPHeaders
echo "Listo. Nodo principal en http://127.0.0.1:5001 (Gateway 8080) y réplica en http://127.0.0.1:5002 (Gateway 8081)."
