# Toronyláz

## Szerkezet
- game.js: szabályok és bot
- server.js: szobák, Socket.IO, időzítés
- index.html: felület
- package.json

## Indítás
Telepítsd a Node.js 18+ verziót (nodejs.org), majd a mappában:

    npm run play

Megnyitás: http://localhost:3000. Azonos Wi-Fi-n a többiek: http://A_GÉPED_IP_CÍME:3000

## Gyors publikus link (amíg a géped fut)
Egy második terminálban:

    npx cloudflared tunnel --url http://localhost:3000

A kiírt https://….trycloudflare.com címet küldd el. Fiók nem kell.

## Állandó link: Render (ingyenes csomag)
1. Töltsd fel az összes fájlt egy GitHub-tárhelyre (iPhone-ról is megy).
2. render.com: New > Web Service, válaszd ki a tárhelyet.
3. Build: `npm install`, Start: `npm start`, csomag: Free.

Az ingyenes példány tétlenség után elalszik (az első betöltés lassú), újraindításkor a szobák elvesznek.

## Játék
Koppints egy lapra (kéz, saját pakli vagy dobópakli teteje), majd egy építőpaklira.
A kör végén válassz kézből egy lapot, és koppints a ⤓ gombra.
30 lapos saját pakli 2–4, 20 lapos 5–6 játékosnál. ★ = joker.
Lecsatlakozott játékos helyett 20 mp után bot lép; visszatéréskor átveheti. Kilépőt bot helyettesít.
Lejárt időnél a kéz első lapja kerül egy dobópaklira.
Teszteléshez a második játékost privát ablakban nyisd meg.

## Telepítés telefonra (HTTPS link kell)
- iPhone: Safari > Megosztás > Hozzáadás a Főképernyőhöz.
- Android: Chrome menü > Alkalmazás telepítése.
A telepített iPhone-alkalmazás külön tárhelyet használ: meccs közben ne válts Safariról, a meghívólink Safariban nyílik meg, az appban a kódot írd be.

## Fiókok (PostgreSQL)
Állítsd be a `DATABASE_URL` környezeti változót (Renderen az adatbázis Internal URL-je). A migrációk induláskor lefutnak.
Biztonsági mentés: `pg_dump "$EXTERNAL_DATABASE_URL" -Fc -f mentes.dump`, visszaállítás: `pg_restore -d "$UJ_URL" mentes.dump`.
Teszt: `npm install && npm test`
