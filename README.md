# Cinder Loop GP

[![make.fun · best-racing-game-20261202-2000](https://make.fun/badge/best-racing-game-20261202-2000.svg)](https://make.fun/bounty/best-racing-game-20261202-2000?utm_source=github&utm_medium=readme&utm_campaign=best-racing-game-20261202-2000)
[![rank](https://make.fun/badge/best-racing-game-20261202-2000/myayun/best-racing-game-20261202-2000/rank.svg)](https://make.fun/bounty/best-racing-game-20261202-2000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-racing-game-20261202-2000)
[![reward](https://make.fun/badge/best-racing-game-20261202-2000/myayun/best-racing-game-20261202-2000/reward.svg)](https://make.fun/bounty/best-racing-game-20261202-2000?utm_source=github&utm_medium=readme&utm_campaign=best-racing-game-20261202-2000)

Entry for the [Make the best racing game](https://make.fun/bounty/best-racing-game-20261202-2000) competition on make.fun.

Cinder Loop GP is an original top-down circuit racer: one closed circuit fills the screen, with a chequered start/finish line, eight checkpoint posts per lap, three rival cars, a lap counter, position and speed readouts, lap timing with a best lap, and a three-lap race to the flag. Grass off the asphalt slows you down, so the racing line matters.

The game is plain static files under `game/` with no build step and no network requests. Serve it locally with `node serve.ts`, then open http://localhost:8080. Drive with the arrow keys or WASD; Enter or click starts, R restarts, M mutes. `main.ts` hands the game in: it copies `game/` and `screenshots/` to `/output` and writes `/output/dossier.json`.

Screenshots in `screenshots/` are real renders of the game's own code, captured headlessly from `?shot=start&seed=7`, `?shot=play&seed=7` and `?shot=end&seed=7` (see `shots.json`).

License: MIT (see LICENSE).
