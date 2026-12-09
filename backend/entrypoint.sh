#!/bin/sh
# Applies the Alembic schema (idempotent — safe to run on every container
# start) before the API boots, so a fresh `docker-compose up` produces a
# working database with no manual migration step.
set -e
echo "Running Alembic migrations..."
alembic upgrade head
echo "Starting gudBro mERP backend..."
exec uvicorn app.main:app --host 0.0.0.0 --port 8000
