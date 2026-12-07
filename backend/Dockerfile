# Production Dockerfile for Render Free Tier (512 MB RAM) & Hugging Face Spaces (Port 7860)
FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    MPLCONFIGDIR=/tmp/matplotlib \
    PORT=7860

WORKDIR /app

# Install minimal runtime & build libraries (libpq-dev for psycopg2, libgomp1 for SciPy/NumPy)
RUN apt-get update && apt-get install -y --no-install-recommends \
    gcc \
    libpq-dev \
    libgomp1 \
    curl \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Non-root UID 1000 user with writable matplotlib config dir
RUN useradd -m -u 1000 user \
    && mkdir -p /tmp/matplotlib /app \
    && chown -R user:user /app /tmp/matplotlib \
    && chmod -R 777 /tmp/matplotlib

COPY requirements.txt /app/requirements.txt
RUN pip install --no-cache-dir -r /app/requirements.txt

# Copy backend application code
COPY --chown=user:user . /app

USER user

EXPOSE 7860

CMD ["sh", "-c", "uvicorn main:app --host 0.0.0.0 --port ${PORT:-7860}"]
