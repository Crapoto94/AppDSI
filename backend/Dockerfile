# Stage 1: Build the backend application
# Alpine figée en 3.21 : seule version à fournir postgresql16-client (même version
# majeure que le serveur PostgreSQL) ; node:lts-alpine a basculé sur une Alpine qui ne l'a plus.
FROM node:24-alpine3.21 AS builder
WORKDIR /app

# Outils de build pour les modules natifs (sqlite3, etc.).
# py3-setuptools fournit le shim "distutils" (supprimé de Python 3.12) requis
# par node-gyp lorsque le binaire pré-compilé n'est pas dispo (fallback source).
# net-snmp-tools pour les tests SNMP des copieurs
# tzdata : nécessaire pour que TZ=Europe/Paris soit pris en compte (Alpine est en UTC sans ça)
# postgresql16-client : pg_dump / psql des sauvegardes (structure + données). Même
# version majeure que le serveur ; sans lui la sauvegarde ne contient que les données.
RUN apk add --no-cache make gcc g++ python3 py3-setuptools net-snmp-tools tzdata postgresql16-client

# Copier les fichiers de package et installer les dépendances
COPY package*.json ./
RUN npm ci --omit=dev

# Copier le reste du code source
COPY . .

# Créer les répertoires de stockage avec permissions appropriées
RUN mkdir -p /app/uploads /app/file_commandes /app/file_factures /app/file_certif /app/file_telecom /app/magapp_img /app/file_reunions /app/file_projets /app/file_contrats /app/logs /app/data && \
    chmod 755 /app/uploads /app/file_commandes /app/file_factures /app/file_certif /app/file_telecom /app/magapp_img /app/file_reunions /app/file_projets /app/file_contrats /app/logs /app/data

# Exposer le port utilisé par le serveur backend
EXPOSE 3001

# Active le provider OpenSSL legacy : la lib smb2 (accès au partage UNC en SMB
# direct, sans montage CIFS) utilise NTLM (MD4/RC4) désactivé par défaut sous
# OpenSSL 3 (Node >= 18). Indispensable pour l'écriture sur le partage Samba.
ENV NODE_OPTIONS="--openssl-legacy-provider"

# Fuseau horaire par défaut du conteneur (surchargé par docker-compose si besoin)
ENV TZ=Europe/Paris

# Commande pour démarrer le serveur backend
CMD [ "node", "server.js" ]