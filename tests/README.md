# Drafting e2e tests

Run from the repo root. Each script starts `server.py` in a temp folder and drives it with a local Chrome.

```sh
npm i --prefix tests playwright-core   # needs Google Chrome installed at /Applications/Google Chrome.app
node tests/check.js                    # also: live.js, fontsize.js, base.js
```
