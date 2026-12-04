# ============================================================
#  شارکوت | Charcot — ایمیج داکر (برای هر هاستی که داکر پشتیبانی می‌کند)
#  ساخت:   docker build -t charcot .
#  اجرا:   docker run -d --name charcot -p 8080:8080 \
#            -v charcot-data:/app/data --env-file .env.production charcot
# ============================================================
FROM node:24-alpine

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8080 \
    DATA_DIR=/app/data

WORKDIR /app

# هیچ وابستگی npm نداریم؛ فقط کد و فایل‌های سایت کپی می‌شوند.
COPY . .

# دیتابیس و کلید نشست در این مسیر ذخیره می‌شوند؛ برای ماندگاری،
# این مسیر را روی یک volume سوار کن.
VOLUME ["/app/data"]
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD wget -qO- http://127.0.0.1:8080/api/health >/dev/null 2>&1 || exit 1

CMD ["node", "server/index.mjs"]
