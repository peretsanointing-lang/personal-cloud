# Bureau web : un seul serveur

Le bureau (`apps/web`, servi en `GET /` par `cmd/api -web`) est un client
complet du plan de contrôle, pas une maquette : chaque app parle aux vraies
routes REST, WebSocket et SSE.

## Topologie

```text
navigateur ── même origine ──► cmd/api
  │                              ├─ / (statique + repli SPA, sans auth)
  │                              ├─ /healthz, /v1/* (gateway + auth)
  │                              └─ /terminal/* (page historique)
  ├─ fetch + Authorization: Bearer [REDACTED]
  ├─ EventSource /v1/events?token=… (le flux ne peut pas poser d'en-tête)
  └─ WebSocket /v1/workspaces/{id}/exec?argv=…&token=…
```

## Authentification navigateur

`EventSource` et `WebSocket` ne peuvent pas poser d'en-tête
`Authorization`. Les gardes (`services/api`, `services/gateway`)
acceptent donc `?token=` **sur les GET uniquement** : flux SSE, upgrade
exec et lectures. Toute mutation exige l'en-tête, pour que les jetons ne
traînent pas dans des URL qui changent l'état.

Le bureau se connecte comme appareil `web-desktop` via
`POST /v1/auth/login` (route ouverte) et garde le jeton en mémoire +
`sessionStorage` : chaque onglet/appareil a sa session, mais tous voient
le même état serveur — d'où la continuité multi-écrans.

## Temps réel

- `GET /v1/events` (SSE, `services/api/events.go`) diffuse les 10 types
  du catalogue (`docs/protocols/events.md`), avec filtres `?type=` et
  `?workspace_id=`. Les apps se rafraîchissent à la réception au lieu de
  scruter, et les événements majeurs lèvent des notifications.
- Le terminal est un émulateur VT100-lite maison (`js/term.js`, zéro
  dépendance) branché sur l'exec WebSocket : stdin en messages
  texte/binaire, stdout+stderr en binaire, `error: …` final en cas
  d'échec — remplaçant le stub xterm.js sur CDN de `/terminal/{id}`.

## Repli hors-ligne

Si `/healthz` est injoignable, le bureau démarre quand même : chaque app
affiche un jeu de démonstration aux mêmes formes que l'API, avec un badge
« démo » et les mutations désactivées. Les erreurs HTTP 4xx/5xx du
serveur, elles, restent des erreurs affichées — jamais silencieusement
changées en démo.
