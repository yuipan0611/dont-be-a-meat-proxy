#!/bin/sh
# 用法：sh ops/oauth/save-client-secret.sh github|google
# 把剪貼簿裡的 OAuth Client Secret 存到 ~/.config/hub-oauth/<provider>-client.secret（600），存完清空剪貼簿；不印出內容。
set -eu
p=${1:-}
case "$p" in github|google) ;; *) echo "請指定 github 或 google，例如：sh ops/oauth/save-client-secret.sh github"; exit 2;; esac
d="$HOME/.config/hub-oauth"; f="$d/$p-client.secret"
mkdir -p "$d"; chmod 700 "$d"
k=$(pbpaste | tr -d '\r\n ')
case "$k" in *[!A-Za-z0-9_-]*|'') echo "剪貼簿內容不像 Client Secret，沒有存。請重新複製再跑。"; exit 1;; esac
[ ${#k} -ge 24 ] && [ ${#k} -le 72 ] || { echo "長度 ${#k} 不像 Client Secret，沒有存（Client ID 不是 Secret）。"; exit 1; }
if [ "$p" = google ]; then case "$k" in GOCSPX-*) ;; *) echo "Google 的 Client Secret 通常以 GOCSPX- 開頭，這看起來不是，沒有存。"; exit 1;; esac; fi
umask 077; printf '%s' "$k" > "$f"; chmod 600 "$f"; unset k
printf '' | pbcopy
echo "saved $p: $(wc -c < "$f" | tr -d ' ') chars"
