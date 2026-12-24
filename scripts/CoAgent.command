#!/bin/sh
set -eu
umask 077
cd -P "$(/usr/bin/dirname "$0")"

# Finder's launch environment may not include Homebrew or user-level tools.
export PATH="${PATH:-/usr/bin:/bin}:/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$HOME/.bun/bin:$HOME/.npm-global/bin:$HOME/.opencode/bin:$HOME/.kiro/bin:$HOME/.amp/bin:$HOME/.cursor/bin:$PWD/bin"

printf '%s\n' 'CoAgent · 正在打开本机工作区。' \
  '请保留此终端窗口。按 Control+C 停止服务。请勿分享下面的本机地址。'
exec "$PWD/bin/node" --disable-warning=ExperimentalWarning "$PWD/backend/main.mjs" open
