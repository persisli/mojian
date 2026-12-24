# 墨笺 Markdown 阅读器：纯静态站点 + proxy.php 同源抓取代理
# 用官方 php-apache 镜像，静态文件和 PHP 代理一起跑，Northflank 等容器平台可直接部署
FROM php:8.2-apache

# .htaccess 里用到了 mod_expires / mod_headers（mod_rewrite 顺手启用，便于以后加规则）
RUN a2enmod rewrite expires headers

# 让 .htaccess 生效（官方镜像默认 AllowOverride None），并关闭目录列表（防止 /assets/ 被列目录）
RUN sed -ri 's/AllowOverride None/AllowOverride All/g' /etc/apache2/apache2.conf \
 && sed -ri 's/Options Indexes FollowSymLinks/Options -Indexes +FollowSymLinks/' /etc/apache2/apache2.conf

# 站点文件（index.html / scripts / styles / libs / assets / proxy.php ...）
COPY . /var/www/html/

# 启动脚本：平台注入 PORT 时改用该端口监听（默认 8080）
RUN printf '%s\n' \
      '#!/bin/sh' \
      'set -e' \
      'PORT="\${PORT:-8080}"' \
      'sed -ri "s/^Listen .*/Listen \${PORT}/" /etc/apache2/ports.conf' \
      'sed -ri "s/:80>/:\${PORT}>/" /etc/apache2/sites-enabled/000-default.conf' \
      'exec apache2-foreground' \
    > /usr/local/bin/start.sh && chmod +x /usr/local/bin/start.sh

# 部署在 Northflank / 反代后面：用真实访客 IP 限速，并用 X-Forwarded-Proto 判断 https 端口，
# 否则 proxy.php 的同源校验会把本站 Origin（domain:443）和内部端口（:8080）对不上而返回 403
ENV PORT=8080 \
    TRUST_PROXY_HEADER=1

EXPOSE 8080

CMD ["/usr/local/bin/start.sh"]
