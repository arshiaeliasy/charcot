#!/usr/bin/env bash
# ============================================================
#  شارکوت | Charcot — نصب خودکار روی Ubuntu (Oracle Cloud Free / هر VPS)
# ------------------------------------------------------------
#  اجرا روی سرور تازه:
#     sudo bash deploy/setup-ubuntu.sh charcot.example.com
#     sudo bash deploy/setup-ubuntu.sh charcot.example.com https://github.com/arshiaeliasy/charcot.git
#
#  اگر دامنه ندادی، سایت روی IP سرور و پورت ۸۰ بالا می‌آید (بدون HTTPS).
#  اسکریپت: Node 24 + Caddy (HTTPS خودکار) + systemd + فایروال را ست می‌کند.
# ============================================================
set -euo pipefail

DOMAIN="${1:-}"
REPO="${2:-https://github.com/arshiaeliasy/charcot.git}"
APP_DIR="/opt/charcot"
APP_USER="charcot"

log()  { printf '\033[1;36m[charcot]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[charcot]\033[0m %s\n' "$*"; }
die()  { printf '\033[1;31m[charcot]\033[0m %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "این اسکریپت را با sudo اجرا کن."

log "۱/۷ به‌روزرسانی بسته‌ها و نصب پیش‌نیازها"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq curl git ca-certificates gnupg apt-transport-https ufw >/dev/null
apt-get install -y -qq iptables-persistent >/dev/null 2>&1 || true

log "۲/۷ نصب Node.js 24 (اگر نبود)"
if ! command -v node >/dev/null 2>&1 || [ "$(node -v | sed 's/v\([0-9]*\).*/\1/')" -lt 24 ]; then
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash - >/dev/null
  apt-get install -y -qq nodejs >/dev/null
fi
log "    نسخهٔ Node: $(node -v)"

log "۳/۷ نصب Caddy (وب‌سرور با HTTPS خودکار)"
if ! command -v caddy >/dev/null 2>&1; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
  apt-get update -qq
  apt-get install -y -qq caddy >/dev/null
fi
log "    نسخهٔ Caddy: $(caddy version | head -n1)"

log "۴/۷ ساخت کاربر سرویس و گرفتن کد پروژه"
id -u "$APP_USER" >/dev/null 2>&1 || useradd --system --create-home --shell /usr/sbin/nologin "$APP_USER"
if [ -d "$APP_DIR/.git" ]; then
  git -C "$APP_DIR" pull --ff-only
else
  rm -rf "$APP_DIR"
  git clone --depth 1 "$REPO" "$APP_DIR"
fi
mkdir -p "$APP_DIR/data"
chown -R "$APP_USER:$APP_USER" "$APP_DIR"

log "۵/۷ ساخت فایل تنظیمات (.env) و رمز ادمین"
if [ ! -f "$APP_DIR/.env" ]; then
  ADMIN_PASSWORD="$(head -c 24 /dev/urandom | base64 | tr -d '/+=' | cut -c1-18)"
  PUBLIC_URL=""
  ALLOWED_HOSTS=""
  if [ -n "$DOMAIN" ]; then
    PUBLIC_URL="https://$DOMAIN"
    ALLOWED_HOSTS="$DOMAIN,www.$DOMAIN"
  fi
  cat > "$APP_DIR/.env" <<EOF
# تولیدشده به‌صورت خودکار توسط deploy/setup-ubuntu.sh
NODE_ENV=production
HOST=127.0.0.1
PORT=8080
TRUST_PROXY=1
PUBLIC_URL=$PUBLIC_URL
ALLOWED_HOSTS=$ALLOWED_HOSTS

ADMIN_USERNAME=arshia_admin
ADMIN_PASSWORD=$ADMIN_PASSWORD
ADMIN_FULLNAME=مدیر سایت شارکوت
ADMIN_EMAIL=admin@charcot.local

SESSION_TTL_DAYS=30
COOKIE_SAMESITE=lax
ALLOW_REGISTRATION=true
EOF
  chmod 600 "$APP_DIR/.env"
  chown "$APP_USER:$APP_USER" "$APP_DIR/.env"
else
  warn "فایل .env از قبل وجود دارد؛ دست‌نخورده ماند."
  ADMIN_PASSWORD="$(grep -m1 '^ADMIN_PASSWORD=' "$APP_DIR/.env" | cut -d= -f2-)"
fi

log "۶/۷ نصب سرویس systemd"
install -m 644 "$APP_DIR/deploy/charcot.service" /etc/systemd/system/charcot.service
systemctl daemon-reload
systemctl enable charcot >/dev/null
systemctl restart charcot
sleep 2
systemctl is-active --quiet charcot || { journalctl -u charcot -n 30 --no-pager; die "سرویس بالا نیامد."; }

log "۷/۷ تنظیم Caddy و فایروال"
if [ -n "$DOMAIN" ]; then
  # فقط دامنهٔ اصلی؛ اگر www را هم داری، بلوک زیر را از حالت کامنت دربیاور
  # (www باید رکورد DNS داشته باشد وگرنه Caddy نمی‌تواند برایش گواهی بگیرد)
  cat > /etc/caddy/Caddyfile <<EOF
$DOMAIN {
    encode gzip
    reverse_proxy 127.0.0.1:8080 {
        header_up X-Forwarded-For {remote_host}
        header_up X-Forwarded-Proto {scheme}
        header_up Host {host}
    }
    header {
        -Server
        Strict-Transport-Security "max-age=31536000; includeSubDomains"
    }
}

# www.$DOMAIN {
#     redir https://$DOMAIN{uri} permanent
# }
EOF
else
  cat > /etc/caddy/Caddyfile <<'EOF'
:80 {
    encode gzip
    reverse_proxy 127.0.0.1:8080 {
        header_up X-Forwarded-For {remote_host}
        header_up X-Forwarded-Proto {scheme}
        header_up Host {host}
    }
}
EOF
  warn "دامنه ندادی؛ سایت روی http://<IP-سرور> بالا می‌آید (بدون HTTPS)."
fi
systemctl reload caddy || systemctl restart caddy

ufw allow 22/tcp >/dev/null 2>&1 || true
ufw allow 80/tcp >/dev/null 2>&1 || true
ufw allow 443/tcp >/dev/null 2>&1 || true
ufw --force enable >/dev/null 2>&1 || true

# در Oracle Cloud، ایمیج‌های Ubuntu قوانین iptables سخت‌گیرانه دارند؛
# بدون این خطوط، ترافیک ۸۰/۴۴۳ به سرور نمی‌رسد.
if [ -f /etc/iptables/rules.v4 ]; then
  iptables -C INPUT -p tcp --dport 80 -m state --state NEW -j ACCEPT 2>/dev/null || \
    iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
  iptables -C INPUT -p tcp --dport 443 -m state --state NEW -j ACCEPT 2>/dev/null || \
    iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
  netfilter-persistent save >/dev/null 2>&1 || true
fi

echo
log "✅ نصب کامل شد"
echo "   آدرس سایت     : ${PUBLIC_URL:-http://<IP-سرور>}"
echo "   پنل ادمین     : ${PUBLIC_URL:-http://<IP-سرور>}/admin.html"
echo "   نام کاربری ادمین: arshia_admin"
echo "   رمز عبور ادمین : ${ADMIN_PASSWORD:-<در فایل /opt/charcot/.env>}"
echo
echo "   بررسی سلامت  : curl -s localhost:8080/api/health"
echo "   لاگ سرویس     : journalctl -u charcot -f"
echo "   به‌روزرسانی کد  : cd /opt/charcot && sudo git pull && sudo systemctl restart charcot"
echo "   پشتیبان‌گیری    : cd /opt/charcot && sudo -u charcot npm run backup"
echo
warn "یادت باشد در پنل ابری (Oracle/AWS/...) پورت‌های 80 و 443 را در Security List هم باز کنی."
