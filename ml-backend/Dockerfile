FROM python:3.11-slim

WORKDIR /app

# Required for scikit-learn / xgboost OpenMP runtime on slim Debian
RUN apt-get update \
    && apt-get install -y --no-install-recommends libgomp1 \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

# Create writable directory for saved models
RUN mkdir -p /app/saved_models && chmod 777 /app/saved_models

ENV PORT=7860
EXPOSE 7860

CMD ["sh", "-c", "uvicorn main:app --host 0.0.0.0 --port ${PORT:-7860}"]
