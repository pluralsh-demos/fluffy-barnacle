# Palm Heat

A crime-caper property trading board game for 2 to 6 players in the browser. Buy up a sun-baked coastal
town, charge your rivals rent, pull heists, and keep your heat down. Play with friends by sharing a table code,
or fill empty seats with bots.

All names, art, cards and sounds are original. Every sound effect and the backing track are synthesized live
in the browser with the Web Audio API (`public/sound.js`). There are no audio files.

- Node 20+ server with one dependency (`ws`). The browser client is plain HTML/CSS/JS with no build step.
- The server enforces every rule and runs the bots.
- Game state lives in memory, so run **one replica** (the Helm chart does).

## Run it locally

```sh
npm install
npm start            # http://localhost:8080
npm test             # rules tests, 300 bot games, server smoke test, Helm chart check
```

## How it plays

The usual property-trading loop: roll two dice, move, buy what's unowned, pay rent on what isn't yours.
A full color set doubles its rent and lets you build up to 3 stash houses, then an Empire. Mortgage and trade
to stay afloat. If you can't cover a payment, upgrades are sold and properties mortgaged automatically; if
that's still not enough, you're out and your creditor takes everything.

**Game length** (host picks in the lobby): 15, 25 or 40 rounds, after which the highest net worth wins, or
until one player is left.

### What's different

| Mechanic | How it works |
|---|---|
| **Heat** (0–5, shown as a police light bar) | Heists and shady phone calls raise it. Reaching 5 sends you to County Lockup and resets heat to 2. |
| **Heists** | Armored Truck ($150) and Jewelry Store ($250). Choose to pull the job: roll 7+ on two dice to score (heat +1); fail and heat +2. |
| **Police stops** | Start a turn at heat 3+ and there's a chance you're pulled over and fined $40 × heat (heat −1). |
| **Laying low** | Passing Payday: +$200 and heat −1. Beach Party: heat −2. Bribe: $100 for heat −1, any time on your turn. |
| **County Lockup** | Roll doubles (3 tries), post $50 bail, or use a Lawyer card. The Checkpoint corner sends you there. |
| **The Feed** | Viral-moment cards: ad money, brand collabs, hurricane repairs, trending mugshots. |
| **Burner Phone** | Shady-call cards: getaway-driver jobs, stings, and two you can keep: **Lawyer** (get out of Lockup) and **Inside Man** (your next heist can't fail). |
| **Marinas and utilities** | Four marinas ($25 to $200 by how many the owner has) and two utilities (4× or 10× the dice). |
| **Deals** | On your turn, offer any mix of properties and cash to any player. Bots answer offers and make their own. Unanswered offers decline after 2 minutes. |

## Deploy to Kubernetes

The game ships as a Helm chart in `chart/palm-heat` with two modes:

| `source` | What runs | Needs |
|---|---|---|
| `configmap` (default) | The game packed into the chart (`chart/palm-heat/app/`), mounted from a ConfigMap on the stock `node:22-alpine` image | Nothing to build. The cluster must be able to pull `node:22-alpine` |
| `image` | An image built from the `Dockerfile` | CI pushing `ghcr.io/<owner>/palm-heat` (the included workflow does on `main`) |

```sh
helm install palm-heat chart/palm-heat -n palm-heat --create-namespace \
  --set ingress.host=palm-heat.example.org
```

Without an ingress: `--set ingress.enabled=false`, then
`kubectl -n palm-heat port-forward svc/palm-heat 8080:80` and open http://localhost:8080.

Useful values: `ingress.className`, `ingress.annotations`, `ingress.tls`, `botDelayMs`, `resources`,
`nodeSelector`, `tolerations`. See `chart/palm-heat/values.yaml`.

**After changing anything in `server/` or `public/`, run `npm run sync-chart`** so the chart's packed copy matches.
`npm test` fails if they drift apart. The pod restarts on its own when the packed files change.

### With Plural

`plural/` has a `GitRepository` and a `ServiceDeployment` that deploy the chart from this repo. Fill in the repo
URL, `clusterRef.name` and `ingress.host`, then `kubectl apply -f plural/` on your management cluster (or add the
repo and service in the Plural console: folder `chart/palm-heat`, ref `main`).

### Notes

- The ingress raises nginx's proxy timeouts to an hour so idle WebSockets aren't dropped. With another
  ingress controller, set the equivalent in `ingress.annotations`.
- The server binds to all addresses, so it works on IPv6-only and dual-stack clusters.
- A pod restart ends games in progress. Players can rejoin a running game after a dropped connection; their seat
  is tied to a token in the browser.
- One replica only. Scaling out would need sticky routing by table code or a shared store such as Redis.

## Layout

```
server/board.js     the 32 squares, rents, card decks
server/engine.js    rules engine (server-authoritative)
server/bots.js      bot players, including trading
server/index.js     HTTP + WebSocket server, rooms
public/             browser client (app.js, sound.js, style.css)
test/               rules tests, bot simulation, server smoke test, chart check
chart/palm-heat/    Helm chart (app/ is a packed copy of the game: npm run sync-chart)
plural/             optional Plural CD resources
```

Fonts: Bungee, Barlow and Barlow Condensed, under the SIL Open Font License (see `public/fonts/`).
