#!/usr/bin/env bash
# ==============================================================================
# Script de configuración segura de nodos IPFS Kubo (Trabajo Tutelado - Nivel 1)
# - Restringe Access-Control-Allow-Origin ESTRICTAMENTE a ["http://localhost:3000"].
# - NUNCA se utiliza ["*"] porque el puerto 5001 otorga control administrativo
#   total sobre el nodo IPFS (leer, borrar o fijar archivos desde webs maliciosas).
# - Configura ambos nodos (Supermercado en 5001 y Notario en 5002) para mitigar SPOF.
# ==============================================================================

set -e

echo "[1/3] Levantando nodos IPFS con volúmenes persistentes..."
docker compose up -d
sleep 4

configure_cors() {
  local CONTAINER=$1
  echo "[2/3] Aplicando CORS estricto (solo http://localhost:3000) en $CONTAINER..."
  docker exec "$CONTAINER" ipfs config --json API.HTTPHeaders.Access-Control-Allow-Origin '["http://localhost:3000"]'
  docker exec "$CONTAINER" ipfs config --json API.HTTPHeaders.Access-Control-Allow-Methods '["PUT", "POST", "GET"]'
  docker restart "$CONTAINER"
}

configure_cors "ipfs_host"
configure_cors "ipfs_notario"

echo "[3/3] Verificando configuración CORS aplicada en ipfs_host:"
docker exec ipfs_host ipfs config API.HTTPHeaders
echo "Listo. Nodo principal en http://127.0.0.1:5001 (Gateway 8080) y réplica en http://127.0.0.1:5002 (Gateway 8081)."
