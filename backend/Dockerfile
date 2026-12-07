# Production Dockerfile for Hugging Face Spaces (Port 7860) & Cloud Containers
FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    HF_HOME=/tmp/huggingface \
    SENTENCE_TRANSFORMERS_HOME=/tmp/huggingface \
    MPLCONFIGDIR=/tmp/matplotlib \
    PORT=7860

WORKDIR /app

# Install system build & runtime libraries (PostgreSQL client libs, OpenMP, GCC)
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    gcc \
    g++ \
    libpq-dev \
    libgomp1 \
    curl \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Create writable cache directories and Hugging Face standard non-root UID 1000 user
RUN useradd -m -u 1000 user \
    && mkdir -p /tmp/huggingface /tmp/matplotlib /app \
    && chown -R user:user /app /tmp/huggingface /tmp/matplotlib \
    && chmod -R 777 /tmp/huggingface /tmp/matplotlib

# Install CPU-only PyTorch first so sentence-transformers avoids 2+ GB CUDA wheels
RUN pip install --no-cache-dir torch --index-url https://download.pytorch.org/whl/cpu

COPY requirements.txt /app/requirements.txt
RUN pip install --no-cache-dir -r /app/requirements.txt

# Copy backend source with proper non-root ownership
COPY --chown=user:user . /app

# Pre-cache BAAI/bge-base-en-v1.5 as non-root user into writable /tmp/huggingface
USER user
RUN python -c "from sentence_transformers import SentenceTransformer; SentenceTransformer('BAAI/bge-base-en-v1.5')" \
    && chmod -R a+rwX /tmp/huggingface

EXPOSE 7860

CMD ["sh", "-c", "uvicorn main:app --host 0.0.0.0 --port ${PORT:-7860}"]
