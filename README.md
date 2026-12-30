# TheLast

App de révision à l'oral : on dépose ses cours, on les récite, on voit ce qui manque.
Elle s'installe sur l'iPhone depuis Safari (écran d'accueil).

## Ce qu'elle fait

1. Elle lit les documents déposés : PDF, Word, PowerPoint, photos de notes, vocaux.
2. Elle en tire des parties à réciter, faites de points à savoir. Un point sans citation retrouvée dans le cours est écarté.
3. Elle écoute la récitation et classe chaque point : acquis, incomplet, inexact, oublié ou à vérifier. Un verdict sans preuve dans la transcription devient « à vérifier ».
4. Elle fait reprendre les trous un par un, puis les ramène les jours suivants dans Réviser.

À partir de 9 parties, un cours est rangé par chapitres. Ils se renomment, se réunissent, et les parties se déplacent de l'un à l'autre.

L'IA se trompe parfois. Un point se réécrit depuis sa fiche ou depuis une correction. Une transcription se corrige depuis le document : les points concernés sont mis à jour, sauf ceux réécrits à la main.

Supprimer met à la corbeille (Réglages, Corbeille) : tout se remet pendant 30 jours, avec les résultats, puis s'efface. Relire un document ajoute les points manquants sans toucher aux autres.

La lecture des vocaux demande `ffmpeg` (déjà présent sur Render).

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
- `server/` : API Hono, base SQLite, fichiers. `deepseek.ts` parle à l'IA, `study.ts` contient les consignes, `reader.ts` enchaîne le travail, `schedule.ts` espace les révisions.
- `shared/` : types et comparaison entre le texte lu et la transcription.
- `render.yaml` : hébergement Render, avec un disque pour les cours.

La clé DeepSeek reste sur le serveur. Les données sont dans `DATA_DIR`.
