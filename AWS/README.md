# PostIt App - Application Sociale de Post-it

## Description

Application web permettant aux utilisateurs de créer et gérer des post-its colorés disposés librement sur une page web.

## Technologies

- **Backend**: Node.js + Express
- **Database**: MongoDB + Prisma ORM
- **Frontend**: HTML5, CSS3, JavaScript vanilla
- **Sécurité**: Helmet, bcryptjs, rate-limiting

## Installation

### Prérequis

- Node.js 16+ 
- NPM ou Yarn
- MongoDB 4.4+ (local ou MongoDB Atlas)

### Étapes d'installation

1. **Cloner le projet**
```bash
cd postit-app
```

2. **Installer les dépendances**
```bash
npm install
```

3. **Configurer MongoDB**

Option A: MongoDB local
```bash
# Installer MongoDB Community Edition
# https://docs.mongodb.com/manual/installation/
# Lancer le service MongoDB
```

Option B: MongoDB Atlas
```bash
# Créer un compte sur https://www.mongodb.com/cloud/atlas
# Créer un cluster et obtenir la chaîne de connexion
```

4. **Configurer les variables d'environnement**
```bash
cp .env.example .env
# Éditer .env avec vos paramètres MongoDB
```

5. **Initialiser la base de données**
```bash
npm run migrate
npm run seed
```

6. **Lancer l'application**

Mode développement:
```bash
npm run dev
```

Mode production:
```bash
npm start
```

L'application sera disponible à http://localhost:3000

## Seed sécurisé (admin)

Le seed ne crée plus d'identifiants admin en dur.

Configurer dans `.env` avant `npm run seed`:
- `SEED_ALLOW_RESET=true`
- `SEED_ADMIN_USERNAME=<admin_username>`
- `SEED_ADMIN_EMAIL=<admin_email>`
- `SEED_ADMIN_PASSWORD=<mot_de_passe_fort>` (obligatoire en production)

Si `SEED_ADMIN_PASSWORD` est vide en développement, le seed génère un mot de passe aléatoire et l'affiche une seule fois.

## Structure de la base de données

### Modèles Prisma

- **User**: Utilisateurs avec rôles (GUEST, USER, MODERATOR, ADMIN)
- **Board**: Tableaux/collections de post-its
- **PostIt**: Post-its avec coordonnées x/y, texte et auteur
- **UserPermission**: Permissions granulaires (CREATE, EDIT, DELETE, ADMIN)

## Fonctionnalités principales

### Phase 1 - Base
- ✅ Schéma MongoDB avec Prisma
- ✅ Modèles User, Board, PostIt
- ✅ Système de rôles et permissions
- ⏳ Authentification (signup/login)
- ⏳ Interface utilisateur
- ⏳ CRUD sur les post-its

### Modules optionnels
1. Modification des post-its
2. Gestion des rôles et permissions avancée
3. Utilisateur guest
4. Plusieurs tableaux
5. Drag & drop
6. Responsive design (mobile)
7. ✅ NoSQL (MongoDB)
8. HTTPS
9. Real-time avec WebSockets

## Routes prévues

```
GET  /                    # Page principale
GET  /signup              # Inscription
POST /signup              # Traitement inscription
GET  /login               # Connexion
POST /login               # Traitement connexion
GET  /logout              # Déconnexion
POST /ajouter             # Ajouter un post-it (AJAX)
POST /effacer/:id         # Supprimer un post-it (AJAX)
POST /modifier/:id        # Modifier un post-it (AJAX)
GET  /liste               # Liste des post-its JSON
GET  /admin               # Panel admin
```

## Fichiers de log

Les logs sont stockés dans `logs/` avec rotation automatique.

## Sécurité

- Mots de passe hashés avec bcryptjs
- Rate limiting activé
- CSRF protection
- Helmet pour headers HTTP sécurisés
- Validation des entrées

## Licence

ISC

## Deploiement Render

### Backend sur Render

1. Cree un nouveau `Web Service` depuis ce repository sur Render.
2. Render detecte `render.yaml` et utilise `npm install` puis `npm start`.
3. Ajoute les variables d'environnement dans Render:

```bash
NODE_ENV=production
TRUST_PROXY=true
DATABASE_URL=<mongodb_atlas_connection_string>
SESSION_SECRET=<secret_aleatoire_32+_caracteres>
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=<ton_email_smtp>
SMTP_PASS=<mot_de_passe_app>
MAIL_FROM=Postit App <ton_email_smtp>
APP_BASE_URL=https://<url_render>
```

4. Lance les migrations sur la base MongoDB si necessaire:

```bash
npm run migrate:deploy
```

5. L’URL Render se trouve dans le dashboard du service:

- ouvre le service
- va dans `Settings` ou `Domains`
- copie le domaine public genere automatiquement, par exemple `https://xxx.onrender.com`

### Fichier d’environnement local

Copie `.env.example` vers `.env` pour le developpement local avant de lancer l’app.
