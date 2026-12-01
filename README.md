# FOODLOG 1.0 — Supabase edition

Cette version ajoute une authentification Supabase, une base PostgreSQL, le stockage privé des photos et la synchronisation cloud.

## Fichiers
- `index.html` : application web mobile-first
- `config.js` : URL du projet et clé publique Supabase
- `supabase/schema.sql` : tables, index, triggers, RLS et bucket privé
- `manifest.webmanifest` et `sw.js` : installation PWA de base

## Étape 1 — Créer le projet Supabase
1. Ouvre https://supabase.com/dashboard
2. Crée un projet (région Europe recommandée si proposée).
3. Choisis un mot de passe de base de données fort et conserve-le dans ton gestionnaire de mots de passe.
4. Attends que le projet soit prêt.

## Étape 2 — Créer les tables et sécuriser les données
1. Dans le projet, ouvre **SQL Editor**.
2. Crée une nouvelle requête.
3. Copie-colle tout le contenu de `supabase/schema.sql`.
4. Exécute la requête.
5. Vérifie dans **Table Editor** que `profiles` et `tastings` existent et dans **Storage** que `foodlog-photos` est privé.

## Étape 3 — Configurer l'application
1. Dans Supabase, ouvre **Project Settings → API** (ou **Data API / API Keys**, selon la version du tableau de bord).
2. Copie l'URL du projet.
3. Copie la clé `anon` ou `publishable` (jamais `service_role` ou `secret`).
4. Remplace les deux valeurs dans `config.js` :
   - `https://VOTRE-PROJET.supabase.co`
   - `VOTRE_CLE_PUBLISHABLE_OU_ANON`

La clé publique est utilisable côté navigateur uniquement parce que les tables et le bucket sont protégés par RLS. Ne publie jamais une clé `service_role`.

## Étape 4 — Authentification
Dans **Authentication → URL Configuration**, ajoute l'URL de ton site dans :
- Site URL
- Redirect URLs

Pour un premier test local, tu peux utiliser `http://localhost:8000/**`.
Dans **Authentication → Providers → Email**, conserve l'authentification par e-mail. Si la confirmation d'adresse est activée, clique le lien reçu avant de te connecter.

## Étape 5 — Lancer en local
Dans le dossier du projet, lance un serveur statique, par exemple :
```bash
python3 -m http.server 8000
```
Puis ouvre `http://localhost:8000`.
Ne lance pas l'application en ouvrant directement `index.html` via `file://` : l'authentification et le service worker nécessitent un serveur HTTP(S).

## Étape 6 — Déployer
Tu peux héberger le dossier sur Netlify, Vercel (site statique) ou Cloudflare Pages.
Publie `index.html`, `config.js`, `manifest.webmanifest` et `sw.js` à la racine.
Après déploiement, ajoute l'URL HTTPS définitive dans les Redirect URLs Supabase.

## Modèle de sécurité
- Chaque ligne de `tastings` porte un `user_id`.
- Les policies RLS limitent SELECT/INSERT/UPDATE/DELETE à `auth.uid()`.
- Les photos sont dans un bucket non public.
- Les chemins de photos commencent par l'UUID du propriétaire.
- L'application génère des URL signées temporaires pour afficher les images.
- La clé `anon`/`publishable` n'est pas un secret ; les policies RLS sont la barrière de sécurité.

## Limites de cette première intégration
- Les fiches et photos sont synchronisées entre appareils après connexion.
- Les images sont servies via des URL signées d'une heure ; l'application les renouvelle au prochain chargement.
- La géolocalisation automatique, la carte interactive, l'IA de reconnaissance et les notifications ne sont pas encore incluses.
- Le service worker est volontairement minimal : ne pas mettre en cache les réponses privées Supabase.
- Pour une vraie mise en production, ajouter une politique de sauvegarde/restauration, tests de sécurité et validation du flux de récupération de mot de passe.

## Dépannage
- `Invalid API key` : vérifie la clé publishable/anon et l'URL dans `config.js`.
- `row-level security` : vérifie que le SQL a été exécuté intégralement et que l'utilisateur est connecté.
- Photos absentes : vérifie que le bucket `foodlog-photos` est privé et que les policies storage ont été créées.
- E-mail de confirmation non reçu : vérifie les spams et la configuration SMTP/Auth du projet.
