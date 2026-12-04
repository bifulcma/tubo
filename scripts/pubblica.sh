#!/bin/zsh
# Pubblica Tubo (GitHub Pages, ramo gh-pages) e TuboF (Vercel) dall ultimo main.
# Uso (dal Mac Studio):  ssh -t mini 'work/tubo/scripts/pubblica.sh'
set -e
export PATH=/opt/homebrew/bin:/usr/local/bin:$PATH
cd ~/work/tubo
SHA=$(git rev-parse --short HEAD)
MSG=$(git log -1 --format=%s | cut -c1-70)
echo "== Compilo Tubo (main $SHA)…"
npm run build >/dev/null
echo "== Pubblico Tubo su GitHub Pages…"
W=$(mktemp -d /tmp/tubo-ghp.XXXX)
git fetch -q origin gh-pages && git branch -f gh-pages origin/gh-pages   # parte sempre da quello pubblicato
git worktree add -q "$W" gh-pages
( cd "$W" && git ls-files -z | xargs -0 git rm -q --cached >/dev/null && find . -mindepth 1 -maxdepth 1 ! -name .git -exec rm -r {} + \
  && cp -R ~/work/tubo/dist/. . && git add -A && git commit -q -m "Pubblica $SHA: $MSG" && git push -q origin gh-pages )
git worktree remove --force "$W"
echo "   fatto: https://bifulcma.github.io/tubo (1-2 minuti)"
echo "== Pubblico TuboF su Vercel…"
npx vercel@latest deploy --prod --yes 2>&1 | grep -E "Aliased|Error" || true
echo "   fatto: https://tubof.vercel.app"
