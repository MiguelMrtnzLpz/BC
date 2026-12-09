# Bot de Monitorización en Telegram — PromoEscrowLoyaltyIPFS

Este servicio en Node.js escucha en tiempo real los eventos emitidos por el contrato inteligente en Ethereum Sepolia (`BrandAuthorizationChanged`, `EscrowDeposited`, `CodeRegistered`, `RewardClaimed`, `FundsWithdrawn`, `FileStoredIPFS`) y envía alertas automáticas a un chat o grupo de Telegram.

## Cómo ponerlo en marcha
1. Crea un bot en Telegram hablando con **@BotFather** (`/newbot`) para obtener tu `TELEGRAM_BOT_TOKEN`.
2. Obtén tu `TELEGRAM_CHAT_ID` hablando con **@userinfobot** (o añadiendo el bot a un grupo).
3. Copia `.env.example` a `.env` y rellena `CONTRACT_ADDRESS`, `TELEGRAM_BOT_TOKEN` y `TELEGRAM_CHAT_ID`.
4. Instala dependencias y arranca el monitor:
   ```bash
   npm install
   npm start
   ```
