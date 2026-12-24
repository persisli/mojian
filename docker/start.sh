#!/bin/sh
# 容器启动脚本：让 Apache 监听平台要求的端口，再交给官方 apache2-foreground
set -e

# 端口优先级：平台注入的 PORT（Northflank / Heroku 风格）> 8080
PORT="${PORT:-8080}"
# 只接受纯数字端口，异常值回退到 8080（避免 Apache 报 "Port must be specified"）
case "$PORT" in
    ''|*[!0-9]*) PORT=8080 ;;
esac

sed -ri "s/^Listen .*/Listen ${PORT}/" /etc/apache2/ports.conf
sed -ri "s/:80>/:${PORT}>/" /etc/apache2/sites-enabled/000-default.conf

exec apache2-foreground
