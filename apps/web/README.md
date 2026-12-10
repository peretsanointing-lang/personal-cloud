# Bureau web Personal Cloud

Fenêtre principale vers votre cloud personnel : un bureau complet servi par
le plan de contrôle lui-même, sans dépendance ni CDN.

## Lancement

```sh
# Depuis la racine du dépôt : un seul serveur (API + bureau).
go run ./cmd/api -addr :8080 -web ./apps/web
```

Ouvrez ensuite `http://localhost:8080/` dans un navigateur.

Le bureau se connecte en santé (`/healthz`), s'authentifie comme appareil
`web-desktop` (`/v1/auth/login`), puis ouvre le flux temps réel
(`/v1/events`). Si le serveur est injoignable, les apps basculent sur une
démo locale explicitement étiquetée « démo ».

## Contenu

- `index.html` — coquille : démarrage, verrouillage, bureau.
- `css/desktop.css` — thème encre et cuivre, sombre/clair, 3 fonds.
- `js/desktop.js` — orchestration : dock, spotlight, liaison live.
- `js/api.js` — client REST + SSE + URL WebSocket exec.
- `js/term.js` — émulateur VT100-lite maison (grille, SGR, historique).
- `js/wm.js` — fenêtres : cascade, déplacement, redimensionnement.
- `js/apps.js` — Fichiers (CRUD + éditeur), Terminal (vrai shell distant),
  Espaces (cycle de vie, clichés, nœuds), Processus (logs suivis),
  Moniteur (journal live), Réglages, À propos.
- `js/store.mjs` — préférences persistées, partagé avec les tests.
- `fonts/` — Pixelify Sans (latin, vendored, licence OFL 1.1 dans
  `fonts/OFL.txt`) pour le chrome pixel.
- `test/` — `node --test apps/web/test/storage.test.mjs`.

## Direction visuelle

Réimplémentation originale d'un OS-bureau « nuit calme » (verre dépoli,
chrome pixel, dock avec labels, projecteur, verrouillage), inspirée par
ClaireOS, le site personnel de Claire Wang (dépôt `ClaireBookworm /
claire-website`, sans licence — aucun code, texte ou asset repris).
Toute la logique métier reste branchée sur l'API Go de ce dépôt.

## Session multi-écrans

Le jeton vit en `sessionStorage` (un par onglet) : rouvrez la même adresse
depuis un autre appareil et vous retrouvez les mêmes espaces, fichiers et
processus, car tout l'état vit côté serveur.
