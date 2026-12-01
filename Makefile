.PHONY: install dev-backend dev-frontend test build up down logs migrate

install:
	python3 -m venv .venv && .venv/bin/pip install -r backend/requirements.txt
	cd frontend && npm install

dev-backend:
	cd backend && ../.venv/bin/python -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload

dev-frontend:
	cd frontend && npm run dev

test:
	cd backend && ../.venv/bin/python -m pytest tests/ -q

build:
	cd frontend && npm run build

migrate:
	cd backend && ../.venv/bin/alembic upgrade head

up:
	docker compose up --build -d

down:
	docker compose down

logs:
	docker compose logs -f api worker
