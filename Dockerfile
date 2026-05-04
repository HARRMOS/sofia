# On utilise une image Node légère
FROM node:18-alpine

# Dossier de travail dans le container
WORKDIR /app

# Copie des fichiers de dépendances
COPY package*.json ./

# Installation des modules
RUN npm install

# Copie du reste des fichiers (server.js et dossier public)
COPY . .

# Le port sur lequel ton serveur écoute
EXPOSE 3000

# Lancement du serveur
CMD ["node", "server.js"]