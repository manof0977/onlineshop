FROM python:3.11-slim

WORKDIR /app
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

RUN useradd -m appuser && mkdir -p /app/data && chown -R appuser:appuser /app
USER appuser

EXPOSE 8000
# Migrations run at app startup (lifespan); entrypoint stays simple.
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
