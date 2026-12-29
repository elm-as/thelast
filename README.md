# TheLast

App de révision à l'oral : on dépose ses cours, on les récite, on voit ce qui manque.
Elle s'installe sur l'iPhone depuis Safari (écran d'accueil).

## Lancer en local

```
npm install
copy .env.example .env
npm run dev
```

Puis ouvrir http://localhost:5173. Sans `ACCESS_CODE`, le code est `revision`.
Le micro demande HTTPS, sauf sur `localhost` : pour tester sur un téléphone, il faut la version en ligne.

## Commandes

| Commande | Rôle |
|---|---|
| `npm run dev` | serveur et interface, avec rechargement |
| `npm run check` | vérification des types |
| `npm test` | tests du serveur et de la comparaison de texte |
| `npm run build` puis `npm start` | version de production |

## Organisation

- `web/` : interface React. `web/audio/` contient la capture du micro.
- `server/` : API Hono, base SQLite, fichiers, appels à DeepSeek.
- `shared/` : types et comparaison entre le texte lu et la transcription.
- `render.yaml` : hébergement Render, avec un disque pour les cours.

La clé DeepSeek reste sur le serveur. Les données sont dans `DATA_DIR`.
